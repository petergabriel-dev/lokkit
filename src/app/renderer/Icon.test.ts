import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { IconName } from "./Icon.tsx";
import { render } from "./render.ts";

const { Icon, IconButton, onTooltipKey } = await import("./Icon.tsx");
const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const HANDOFF = "../../../docs/design/reference/lokkit-ui/icons/";
const names = readdirSync(new URL(HANDOFF, import.meta.url)).filter((file) => file.endsWith(".svg")).map((file) => file.slice(0, -4) as IconName);
// Orders (ADR-0042): the order line's three icons come from the Orders handoff.
const ORDERS = "../../../docs/design/reference/orders/icons/";

/** The shapes of an SVG, with each one's attributes in one order: React and the files write them differently. */
const shapes = (svg: string) => [...svg.matchAll(/<(path|rect|line|circle|polyline)\b([^>]*?)\/?>/g)].map(([, tag, rest]) => [tag, ...[...rest!.matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => a[0]).sort()].join(" "));

test("icons: all 21 are the handoff's shapes, inline, in the text's colour, and hidden from a screen reader", () => {
	assert.equal(names.length, 21);
	for (const name of names) {
		const html = render(Icon, { name });
		assert.match(html, /^<svg class="icon" data-icon="[a-z0-9-]+" data-size="button" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">/, name);
		assert.ok(shapes(html).length > 0, name);
		assert.deepEqual(shapes(html), shapes(read(`${HANDOFF}${name}.svg`)), name);
		assert.doesNotMatch(html, /style=|href|<use|<title/, name);
	}
	assert.match(render(Icon, { name: "x", size: "small" }), /data-size="small"/);
});

test("icons: copy is the chat previews handoff's shape, under Lucide's licence (DiffView.md)", () => {
	const html = render(Icon, { name: "copy" });
	assert.deepEqual(shapes(html), shapes(read("../../../docs/design/reference/chat-previews/icons/copy.svg")));
	assert.ok(read("./Icon.tsx").includes(read("../../../docs/design/reference/chat-previews/icons/LICENSE.txt").split("\n---\n")[0]!.trim()));
});

test("icons: ellipsis is the worker window handoff's shape, Feather's more-horizontal, so it joins that licence's list (WorkerModal.md)", () => {
	assert.deepEqual(shapes(render(Icon, { name: "ellipsis" })), shapes(read("../../../docs/design/reference/worker-window/icons/ellipsis.svg")));
	assert.ok(read("./Icon.tsx").includes("ellipsis (Feather's more-horizontal), external-link, git-branch, plus, settings, square and x come from the Feather project:"));
});

test("icons: the Git handoff's two are its shapes; Feather drew both, so they join that licence's list (GitPane.md)", () => {
	const css = read("../../../docs/design/reference/git/boards/lokkit.css");
	for (const name of ["arrow-down", "git-branch"] as const) {
		const drawn = decodeURIComponent(css.split(`.ic[data-i="${name}"] { --i: url("data:image/svg+xml,`)[1]!.split('")')[0]!).replaceAll("'", '"');
		assert.ok(shapes(drawn).length > 1, name);
		assert.deepEqual(shapes(render(Icon, { name })), shapes(drawn), name);
	}
	assert.match(read("./Icon.tsx"), /\narrow-down, arrow-up, /);
});

test("icons: both licences are in the file", () => {
	const source = read("./Icon.tsx"), [isc, mit] = read(`${HANDOFF}LICENSE.txt`).split("\n---\n");
	assert.ok(source.includes(isc!.trim()));
	assert.ok(source.includes(mit!.split("(for the icons listed above)")[1]!.trim()), "eight of them come from Feather, under MIT");
});

test("icons: the Orders handoff's three are its shapes, inline, in the text's colour, and hidden from a screen reader", () => {
	const orders = readdirSync(new URL(ORDERS, import.meta.url)).filter((file) => file.endsWith(".svg")).map((file) => file.slice(0, -4) as IconName).sort();
	assert.deepEqual(orders, ["circle-alert", "clock", "git-merge"]);
	for (const name of orders) {
		const html = render(Icon, { name });
		assert.match(html, /^<svg class="icon" data-icon="[a-z0-9-]+" data-size="button" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">/, name);
		assert.deepEqual(shapes(html), shapes(read(`${ORDERS}${name}.svg`)), name);
		assert.doesNotMatch(html, /style=|href|<use|<title/, name);
	}
});

test("icons: the Settings handoff's two are its shapes, hidden from a screen reader (Settings.md)", () => {
	const SETTINGS = "../../../docs/design/reference/settings/icons/";
	assert.deepEqual(readdirSync(new URL(SETTINGS, import.meta.url)).filter((file) => file.endsWith(".svg")).sort(), ["external-link.svg", "settings.svg"]);
	for (const name of ["external-link", "settings"] as const) {
		const html = render(Icon, { name });
		assert.match(html, /^<svg class="icon" data-icon="[a-z-]+" data-size="button" aria-hidden="true"/);
		assert.deepEqual(shapes(html), shapes(read(`${SETTINGS}${name}.svg`)), name);
	}
});

test("icon buttons: a shortcut is in the tooltip after the name, never in the accessible name", () => {
	const html = render(IconButton, { icon: "settings", name: "Settings", shortcut: "⌘," });
	assert.match(html, /aria-label="Settings"/);
	assert.ok(html.endsWith('aria-hidden="true">Settings ⌘,</span>'), html);
	assert.equal(html.split("⌘").length, 2);
});

test("icon buttons: a native button with its name, and a tooltip beside it that says the same", () => {
	const html = render(IconButton, { icon: "paperclip", name: "Attach <files>" });
	const [, id] = html.match(/interestfor="([^"]+)"/)!;
	assert.match(html, /^<button type="button" interestfor="[^"]+" aria-label="Attach &lt;files&gt;" class="button button-quiet button-icon"><svg /);
	assert.ok(html.endsWith(`</button><span id="${id}" popover="hint" class="tooltip" aria-hidden="true">Attach &lt;files&gt;</span>`), html);
});

test("icon buttons: every variant and state", () => {
	const button = (props: object) => render(IconButton, { icon: "x", name: "Close", ...props }).match(/^<button[^>]*>/)![0];
	assert.match(button({ tone: "primary", round: true }), /class="button button-primary button-icon button-round"/);
	assert.match(button({ small: true }), /class="button button-quiet button-icon button-small"/);
	assert.match(render(IconButton, { icon: "x", name: "Close", small: true }), /<svg class="icon" data-icon="x" data-size="small"/);
	assert.match(button({ className: "mine" }), /class="button button-quiet button-icon mine"/);
	assert.match(button({ disabled: true, title: "Wait for the turn to end." }), /disabled="" title="Wait for the turn to end\."/);
	assert.match(button({ name: "Sending…", "aria-busy": true }), /aria-busy="true"[^>]*aria-label="Sending…"/);
	assert.match(button({ "aria-pressed": true }), /aria-pressed="true"/);
	assert.match(button({ type: "submit" }), /type="submit"/);
});

test("a tooltip's Escape hides it and goes no further; without one, or while composing, the key is left alone", () => {
	const did: string[] = [];
	const press = (key: string, open: boolean, isComposing = false) => {
		did.length = 0;
		const event = { key, isComposing, preventDefault: () => did.push("prevented"), stopImmediatePropagation: () => did.push("stopped") };
		onTooltipKey(event, () => (open ? { hidePopover: () => did.push("hidden") } as unknown as HTMLElement : null));
		return did.join();
	};
	assert.equal(press("Escape", true), "prevented,stopped,hidden");
	assert.equal(press("Escape", false), "");
	assert.equal(press("Escape", true, true), "");
	assert.equal(press("Enter", true), "");
	assert.equal(read("./Icon.tsx").split("addEventListener").length - 1, 1, "one listener for the window");
	assert.ok(read("./Icon.tsx").includes('window?.addEventListener("keydown", onTooltipKey, true);'), "before the field and the dialog");
});

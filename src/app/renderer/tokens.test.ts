import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// WCAG 2.2 AA for the base tokens, light and dark (docs/design/README.md, Contrast). Only blocks whose
// selector is exactly `:root` count, so a scoped override never stands in for a base value.
const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Each `selector { body }` at this level, with nested blocks kept whole in the body. */
function blocks(text: string): { selector: string; body: string }[] {
	const found: { selector: string; body: string }[] = [];
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		if (text[i] !== "{") continue;
		let depth = 1;
		let j = i + 1;
		for (; depth > 0; j++) depth += text[j] === "{" ? 1 : text[j] === "}" ? -1 : 0;
		found.push({ selector: text.slice(start, i).trim(), body: text.slice(i + 1, j - 1) });
		start = i = j;
	}
	return found;
}

const declarations = (body: string) => Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
const top = blocks(css);
const light = Object.assign({}, ...top.filter((b) => b.selector === ":root").map((b) => declarations(b.body))) as Record<string, string>;
const darkMedia = top.filter((b) => b.selector === "@media (prefers-color-scheme: dark)").flatMap((b) => blocks(b.body)).filter((b) => b.selector === ":root");
assert.equal(darkMedia.length, 1, "one base dark block");
const dark = { ...light, ...declarations(darkMedia[0]!.body) };

function resolve(tokens: Record<string, string>, name: string): string {
	let value = tokens[name];
	for (let hops = 0; value?.startsWith("var("); hops++) {
		assert.ok(hops < 10, `${name}: var() chain too long`);
		value = tokens[value.slice(4, -1).trim()];
	}
	assert.match(value ?? "", /^#[0-9A-Fa-f]{6}$/, `${name} resolves to a #RRGGBB colour`);
	return value!;
}

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function ratio(tokens: Record<string, string>, fg: string, bg: string): number {
	const [a, b] = [luminance(resolve(tokens, fg)), luminance(resolve(tokens, bg))].sort((x, y) => y - x);
	return (a! + 0.05) / (b! + 0.05);
}

const MODES = ["discuss", "plan", "build"] as const;
const TINTS = MODES.map((mode) => `--color-mode-${mode}-tint`);
const CHROMATIC = ["red", "green", "yellow", "blue", "magenta", "cyan"].flatMap((hue) => [hue, `bright-${hue}`]);

/** Every pair the README's contrast table lists: [foreground, background, minimum]. */
const PAIRS: [string, string, number][] = [
	...["--color-text", "--color-text-muted"].flatMap((fg) => ["--color-bg", "--color-surface", ...TINTS].map((bg): [string, string, number] => [fg, bg, 4.5])),
	...MODES.flatMap((mode) => ["--color-bg", "--color-surface", `--color-mode-${mode}-tint`].map((bg): [string, string, number] => [`--color-mode-${mode}`, bg, 4.5])),
	["--color-danger-text", "--color-bg", 4.5],
	["--color-danger-text", "--color-surface", 4.5],
	["--color-warning-text", "--color-warning-bg", 4.5],
	// Code blocks and tool output in the chat view (Worklog, M7).
	...["--color-text", "--color-text-muted", "--color-danger-text"].map((fg): [string, string, number] => [fg, "--color-code-bg", 4.5]),
	["--color-terminal-fg", "--color-terminal-bg", 4.5],
	["--color-terminal-fg", "--color-terminal-selection", 4.5],
	...[...CHROMATIC, "bright-black"].map((name): [string, string, number] => [`--color-terminal-${name}`, "--color-terminal-bg", 4.5]),
	["--color-focus", "--color-bg", 3],
	["--color-focus", "--color-surface", 3],
	["--color-control-border", "--color-bg", 3],
	["--color-control-border", "--color-surface", 3],
	["--color-terminal-cursor", "--color-terminal-bg", 3],
	// Inside a panel the cursor takes its mode's colour (Signal).
	...MODES.map((mode): [string, string, number] => [`--color-mode-${mode}`, "--color-terminal-bg", 3]),
];

test("every token pair in the design README meets WCAG 2.2 AA, light and dark", (t) => {
	for (const [fg, bg, min] of PAIRS) {
		const [l, d] = [ratio(light, fg, bg), ratio(dark, fg, bg)];
		// The README's table is copied from these lines.
		t.diagnostic(`| \`${fg}\` on \`${bg}\`${min === 3 ? " (3:1)" : ""} | ${l.toFixed(2)} | ${d.toFixed(2)} |`);
		assert.ok(l >= min, `light: ${fg} on ${bg} is ${l.toFixed(2)}, needs ${min}`);
		assert.ok(d >= min, `dark: ${fg} on ${bg} is ${d.toFixed(2)}, needs ${min}`);
	}
});

test("the contrast check itself: black on white is 21, a colour on itself is 1", () => {
	const tokens = { "--a": "#000000", "--b": "var(--c)", "--c": "#FFFFFF" };
	assert.equal(ratio(tokens, "--a", "--b"), 21);
	assert.equal(ratio(tokens, "--c", "--b"), 1);
});

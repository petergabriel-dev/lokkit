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

// M10b: the two worker colours; Discuss, Code and Home were retired with their tokens.
const MODES = ["plan", "build"] as const;
const TINTS = MODES.map((mode) => `--color-mode-${mode}-tint`);

/** Every pair the README's contrast table lists: [foreground, background, minimum]. */
const PAIRS: [string, string, number][] = [
	...["--color-text", "--color-text-muted"].flatMap((fg) => ["--color-bg", "--color-surface", ...TINTS].map((bg): [string, string, number] => [fg, bg, 4.5])),
	...MODES.flatMap((mode) => ["--color-bg", "--color-surface", `--color-mode-${mode}-tint`].map((bg): [string, string, number] => [`--color-mode-${mode}`, bg, 4.5])),
	["--color-danger-text", "--color-bg", 4.5],
	["--color-danger-text", "--color-surface", 4.5],
	["--color-warning-text", "--color-warning-bg", 4.5],
	// Code blocks and tool output in the chat view (Worklog, M7).
	...["--color-text", "--color-text-muted", "--color-danger-text"].map((fg): [string, string, number] => [fg, "--color-code-bg", 4.5]),
	["--color-focus", "--color-bg", 3],
	["--color-focus", "--color-surface", 3],
	["--color-control-border", "--color-bg", 3],
	["--color-control-border", "--color-surface", 3],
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

// --- Clear Glass (M10d; docs/design/README.md, Contrast and the legibility rules) ---
// Glass is translucent, so a pair's ground is what the eye sees: each fill composited, source-over, on what lies
// under it. The field is checked at `--ambient-base` and at each pool's centre, and the worst one counts.

type Rgba = [number, number, number, number];

/** A token as [r, g, b, alpha] (0–255 and 0–1), from `#RRGGBB` or `rgb(r g b / a)`, through var() chains. */
function rgba(tokens: Record<string, string>, name: string): Rgba {
	let value = tokens[name];
	for (let hops = 0; value?.startsWith("var("); hops++) {
		assert.ok(hops < 10, `${name}: var() chain too long`);
		value = tokens[value.slice(4, -1).trim()];
	}
	const hex = /^#([0-9A-Fa-f]{6})$/.exec(value ?? "");
	if (hex) return [0, 2, 4].map((i) => Number.parseInt(hex[1]!.slice(i, i + 2), 16)).concat(1) as Rgba;
	const rgb = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(value ?? "");
	assert.ok(rgb, `${name} resolves to #RRGGBB or rgb(r g b / a), not ${value}`);
	return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4])];
}

/** `top` laid over an opaque `under`. */
const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as Rgba;

function lum([r, g, b]: Rgba): number {
	const [R, G, B] = [r, g, b].map((v) => {
		const c = v / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * R! + 0.7152 * G! + 0.0722 * B!;
}

function contrast(a: Rgba, b: Rgba): number {
	const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
	return (hi! + 0.05) / (lo! + 0.05);
}

/** Every opaque ground a text sits on in one theme, by name (the README's Contrast list). */
function grounds(tokens: Record<string, string>): Record<string, Rgba> {
	const t = (name: string) => rgba(tokens, name);
	const out: Record<string, Rgba> = {};
	for (const field of ["--ambient-base", "--ambient-pool-cool", "--ambient-pool-glow"]) {
		const at = field.replace("--ambient-", "");
		const column = over(t("--glass-fill"), t(field));
		out[`a column on ${at}`] = column;
		out[`a column's sheen on ${at}`] = over(t("--glass-sheen"), column);
		out[`a strong fill on a column on ${at}`] = over(t("--glass-fill-strong"), column);
		out[`a button on a column on ${at}`] = over(t("--glass-fill"), column);
		out[`the modal over a column on ${at}`] = over(t("--glass-fill-modal"), over(t("--scrim"), column));
	}
	out["the modal over a primary button"] = over(t("--glass-fill-modal"), over(t("--scrim"), t("--action")));
	out["a float pane (the bubble)"] = over(t("--glass-fill-modal"), t("--ambient-base"));
	out["--surface-solid"] = t("--surface-solid");
	out["--surface-solid-raised"] = t("--surface-solid-raised");
	return out;
}

/** [foreground, minimum, its ground under it]; the tints and the code ground are laid on each ground first. */
const GLASS_PAIRS: [string, number, string | undefined][] = [
	["--ink", 4.5, undefined],
	["--ink-muted", 4.5, undefined],
	["--danger", 4.5, undefined],
	["--ink", 4.5, "--code-ground"],
	["--ink-muted", 4.5, "--code-ground"],
	["--planner", 4.5, "--planner-tint"],
	["--build", 4.5, "--build-tint"],
	["--attention", 4.5, "--attention-tint"],
	["--focus", 3, undefined],
	["--control-stroke", 3, undefined],
];

/** The worst ratio of a pair over every ground, and where. */
function worst(tokens: Record<string, string>, fg: string, layer: string | undefined): { ratio: number; ground: string } {
	let found = { ratio: Infinity, ground: "" };
	for (const [name, ground] of Object.entries(grounds(tokens))) {
		const under = layer ? over(rgba(tokens, layer), ground) : ground;
		const r = contrast(rgba(tokens, fg), under);
		if (r < found.ratio) found = { ratio: r, ground: name };
	}
	return found;
}

test("M10d T3: every Clear Glass pair meets WCAG 2.2 AA on its worst composited ground, light and dark", (t) => {
	for (const [fg, min, layer] of GLASS_PAIRS) {
		const [l, d] = [worst(light, fg, layer), worst(dark, fg, layer)];
		// The README's Contrast table is copied from these lines.
		t.diagnostic(`| \`${fg}\`${layer ? ` on \`${layer}\`` : ""}${min === 3 ? " (3:1)" : ""} | ${l.ratio.toFixed(2)} (${l.ground}) | ${d.ratio.toFixed(2)} (${d.ground}) |`);
		assert.ok(l.ratio >= min, `light: ${fg}${layer ? ` on ${layer}` : ""} is ${l.ratio.toFixed(2)} on ${l.ground}, needs ${min}`);
		assert.ok(d.ratio >= min, `dark: ${fg}${layer ? ` on ${layer}` : ""} is ${d.ratio.toFixed(2)} on ${d.ground}, needs ${min}`);
	}
	// The one primary button: its label on it.
	for (const [theme, tokens] of [["light", light], ["dark", dark]] as const) {
		const r = contrast(rgba(tokens, "--on-action"), rgba(tokens, "--action"));
		t.diagnostic(`| \`--on-action\` on \`--action\` (${theme}) | ${r.toFixed(2)} |`);
		assert.ok(r >= 4.5, `${theme}: --on-action on --action is ${r.toFixed(2)}`);
	}
});

test("M10d T3: legibility rule 4: a primary button behind the modal shows through under 1.3:1", (t) => {
	for (const [theme, tokens] of [["light", light], ["dark", dark]] as const) {
		const g = (name: string) => rgba(tokens, name);
		for (const field of ["--ambient-base", "--ambient-pool-cool", "--ambient-pool-glow"]) {
			const plain = over(g("--glass-fill-modal"), over(g("--scrim"), over(g("--glass-fill"), g(field))));
			const button = over(g("--glass-fill-modal"), over(g("--scrim"), g("--action")));
			const r = contrast(plain, button);
			t.diagnostic(`${theme}, on ${field}: ${r.toFixed(2)}`);
			assert.ok(r < 1.3, `${theme}: the primary button shows through the modal at ${r.toFixed(2)} on ${field}`);
		}
	}
});

test("M10d T3: legibility rule 5: under Reduce transparency every text token holds 4.5:1 on surface-solid and 6.4:1 on surface-solid-raised", (t) => {
	for (const [theme, tokens] of [["light", light], ["dark", dark]] as const) {
		for (const fg of ["--ink", "--ink-muted", "--danger"]) {
			for (const [bg, min] of [["--surface-solid", 4.5], ["--surface-solid-raised", 6.4]] as const) {
				const r = contrast(rgba(tokens, fg), rgba(tokens, bg));
				t.diagnostic(`| \`${fg}\` on \`${bg}\` (${theme}) | ${r.toFixed(2)} |`);
				assert.ok(r >= min, `${theme}: ${fg} on ${bg} is ${r.toFixed(2)}, needs ${min}`);
			}
		}
	}
});

test("M10d T3: compositing itself: half-white over black, and an opaque colour hides what's under it", () => {
	assert.deepEqual(over([255, 255, 255, 0.5], [0, 0, 0, 1]), [127.5, 127.5, 127.5, 1]);
	assert.deepEqual(over([10, 20, 30, 1], [200, 200, 200, 1]), [10, 20, 30, 1]);
	assert.deepEqual(rgba({ "--a": "var(--b)", "--b": "rgb(1 2 3 / 0.5)" }, "--a"), [1, 2, 3, 0.5]);
});

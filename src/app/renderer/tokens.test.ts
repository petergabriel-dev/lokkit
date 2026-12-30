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
	}
	const raised = over(t("--glass-fill-modal"), t("--ambient-base"));
	out["a modal or float pane"] = raised;
	out["a modal's sheen"] = over(t("--glass-sheen"), raised);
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
	// A file's counts, also in the dialog of a switch.
	["--build", 4.5, "--code-ground"],
	["--danger", 4.5, "--code-ground"],
	["--attention", 4.5, undefined],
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

test("open screen: First run has no card, so its text and focus ring meet WCAG 2.2 AA on the bare field, light and dark", (t) => {
	for (const [fg, min] of [["--ink", 4.5], ["--ink-muted", 4.5], ["--danger", 4.5], ["--focus", 3]] as const) {
		const cells = ([["light", light], ["dark", dark]] as const).map(([theme, tokens]) => {
			const [ratio, field] = ["--ambient-base", "--ambient-pool-cool", "--ambient-pool-glow"]
				.map((name) => [contrast(rgba(tokens, fg), rgba(tokens, name)), name] as const)
				.sort((a, b) => a[0] - b[0])[0]!;
			assert.ok(ratio >= min, `${theme}: ${fg} on ${field} is ${ratio.toFixed(2)}, needs ${min}`);
			return `${ratio.toFixed(2)} (\`${field}\`)`;
		});
		// The README's bare-field table is copied from these lines.
		t.diagnostic(`| \`${fg}\`${min === 3 ? " (3:1)" : ""} | ${cells.join(" | ")} |`);
	}
});

test("legibility rule 4: a modal pane carries the field, so nothing behind it shows through its text", () => {
	const app = readFileSync(new URL("./app.css", import.meta.url), "utf8");
	const rule = /\n\.dialog \{([^}]*)\}/.exec(app)?.[1] ?? "";
	assert.match(rule, /background: [^;]*var\(--ambient-base\);/);
	for (const tokens of [light, dark]) assert.equal(rgba(tokens, "--ambient-base")[3], 1, "the last layer is opaque");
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

test("M10d T3: compositing itself: half-white over black, and an opaque colour hides what's under it; black on white is 21", () => {
	assert.equal(contrast([0, 0, 0, 1], [255, 255, 255, 1]), 21);
	assert.equal(contrast([255, 255, 255, 1], [255, 255, 255, 1]), 1);
	assert.deepEqual(over([255, 255, 255, 0.5], [0, 0, 0, 1]), [127.5, 127.5, 127.5, 1]);
	assert.deepEqual(over([10, 20, 30, 1], [200, 200, 200, 1]), [10, 20, 30, 1]);
	assert.deepEqual(rgba({ "--a": "var(--b)", "--b": "rgb(1 2 3 / 0.5)" }, "--a"), [1, 2, 3, 0.5]);
});

test("a selected and a hovered row on a float pane: every colour on them meets WCAG 2.2 AA, light and dark, Reduce transparency included", (t) => {
	for (const fill of ["--float-selected", "--float-hover"]) {
		for (const [fg, min] of [["--ink", 4.5], ["--ink-muted", 4.5], ["--attention", 4.5], ["--danger", 4.5], ["--focus", 3], ["--control-stroke", 3]] as const) {
			const cells = ([["light", light], ["dark", dark]] as const).map(([theme, tokens]) => {
				const g = (name: string) => rgba(tokens, name);
				const pane = over(g("--glass-fill-modal"), g("--ambient-base"));
				const under = { "a float pane": pane, "its sheen": over(g("--glass-sheen"), pane), "--surface-solid-raised": g("--surface-solid-raised") };
				const [ratio, ground] = Object.entries(under).map(([name, on]) => [contrast(g(fg), over(g(fill), on)), name] as const).sort((a, b) => a[0] - b[0])[0]!;
				assert.ok(ratio >= min, `${theme}: ${fg} on ${fill} over ${ground} is ${ratio.toFixed(2)}, needs ${min}`);
				return `${ratio.toFixed(2)} (${ground})`;
			});
			// The README's table for these two fills is copied from these lines.
			t.diagnostic(`| \`${fg}\` on \`${fill}\`${min === 3 ? " (3:1)" : ""} | ${cells.join(" | ")} |`);
		}
	}
});

test("the order line, and a switch that waits in the Git pane: words, text and quiet buttons meet WCAG 2.2 AA on --order-fill and on --attention-tint, light and dark", (t) => {
	// The line sits in the worker window (a modal pane and its sheen) and on a chat card (no fill, on a column on the
	// field). Its own fill is composited over each; waits and stopped lay --attention-tint there instead, and over
	// --surface-solid under Reduce transparency. The Git pane is a column with its sheen.
	const PAIRS: [string, string][] = [
		["--ink", "--order-fill"],
		["--ink-muted", "--order-fill"],
		["--attention", "--order-fill"],
		["--ink", "--attention-tint"],
		["--ink-muted", "--attention-tint"],
		["--attention", "--attention-tint"],
	];
	const under = (tokens: Record<string, string>) => {
		const g = (name: string) => rgba(tokens, name);
		const pane = over(g("--glass-fill-modal"), g("--ambient-base"));
		const out: Record<string, Rgba> = { "the worker window": pane, "its sheen": over(g("--glass-sheen"), pane), "--surface-solid": g("--surface-solid") };
		for (const field of ["--ambient-base", "--ambient-pool-cool", "--ambient-pool-glow"]) {
			const column = over(g("--glass-fill"), g(field));
			out[`a card on a column on ${field.replace("--ambient-", "")}`] = column;
			out[`the Git pane's sheen on ${field.replace("--ambient-", "")}`] = over(g("--glass-sheen"), column);
		}
		return out;
	};
	for (const [fg, layer] of PAIRS) {
		const cells = ([["light", light], ["dark", dark]] as const).map(([theme, tokens]) => {
			const [ratio, ground] = Object.entries(under(tokens))
				.map(([name, on]) => [contrast(rgba(tokens, fg), over(rgba(tokens, layer), on)), name] as const)
				.sort((a, b) => a[0] - b[0])[0]!;
			assert.ok(ratio >= 4.5, `${theme}: ${fg} on ${layer} over ${ground} is ${ratio.toFixed(2)}, needs 4.5`);
			return `${ratio.toFixed(2)} (${ground})`;
		});
		t.diagnostic(`| \`${fg}\` on \`${layer}\` | ${cells.join(" | ")} |`);
	}
});

test("the Git panels: a ticked box, a refusal's border and an open button's words meet WCAG 2.2 AA where they lie, light and dark, Reduce transparency included", (t) => {
	// The panels are modal panes; their text, counts and changes are the pairs above. New here: the box, in --action, and
	// the pane's button while its panel is open, --glass-fill-strong on a column.
	for (const [fg, min, ground] of [["--action", 3, "a modal or float pane"], ["--action", 3, "a modal's sheen"], ["--action", 3, "--surface-solid-raised"], ["--danger", 3, "a modal or float pane"], ["--danger", 3, "--surface-solid-raised"], ["--ink", 4.5, "a strong fill on a column on base"], ["--ink", 4.5, "--surface-solid-raised"]] as const) {
		const cells = ([["light", light], ["dark", dark]] as const).map(([theme, tokens]) => {
			const ratio = contrast(rgba(tokens, fg), grounds(tokens)[ground]!);
			assert.ok(ratio >= min, `${theme}: ${fg} on ${ground} is ${ratio.toFixed(2)}, needs ${min}`);
			return ratio.toFixed(2);
		});
		t.diagnostic(`| \`${fg}\` on ${ground}${min === 3 ? " (3:1)" : ""} | ${cells.join(" | ")} |`);
	}
});

test("the group card: every colour on it and on a hovered row meets WCAG 2.2 AA over a column, light and dark", (t) => {
	// The card is --glass-fill over a column (--glass-fill on the field), a hovered row one more over it. Under Reduce
	// transparency they are --surface-solid and --surface-solid-raised, which the pairs above already cover.
	const under = (tokens: Record<string, string>) => {
		const g = (name: string) => rgba(tokens, name);
		return Object.fromEntries(["--ambient-base", "--ambient-pool-cool", "--ambient-pool-glow"].flatMap((field) => {
			const card = over(g("--glass-fill"), over(g("--glass-fill"), g(field)));
			return [[`the card on ${field.replace("--ambient-", "")}`, card], [`a hovered row on ${field.replace("--ambient-", "")}`, over(g("--glass-fill"), card)]];
		})) as Record<string, Rgba>;
	};
	for (const [fg, min] of [["--ink", 4.5], ["--ink-muted", 4.5], ["--build", 3], ["--attention", 4.5], ["--danger", 4.5], ["--focus", 3]] as const) {
		const cells = ([["light", light], ["dark", dark]] as const).map(([theme, tokens]) => {
			const [ratio, ground] = Object.entries(under(tokens)).map(([name, on]) => [contrast(rgba(tokens, fg), on), name] as const).sort((a, b) => a[0] - b[0])[0]!;
			assert.ok(ratio >= min, `${theme}: ${fg} on ${ground} is ${ratio.toFixed(2)}, needs ${min}`);
			return `${ratio.toFixed(2)} (${ground})`;
		});
		t.diagnostic(`| \`${fg}\`${min === 3 ? " (3:1)" : ""} | ${cells.join(" | ")} |`);
	}
});

test("project tabs: the strip's text, pills and focus ring meet WCAG 2.2 AA on the bare field, a hovered tab and the selected tab, light and dark", (t) => {
	// Tabs sit on the field, not on a column: a hovered tab is --glass-fill over it, the selected one --glass-fill-strong.
	// Under Reduce transparency they are --surface-solid and --surface-solid-raised, which the pairs above already cover.
	const PAIRS: [string, number, string | undefined][] = [
		["--ink", 4.5, undefined],
		["--ink-muted", 4.5, undefined],
		["--attention", 4.5, "--attention-tint"],
		["--build", 4.5, "--build-tint"],
		["--focus", 3, undefined],
	];
	const strip = (tokens: Record<string, string>) => {
		const g = (name: string) => rgba(tokens, name);
		const out: Record<string, Rgba> = {};
		for (const field of ["--ambient-base", "--ambient-pool-cool", "--ambient-pool-glow"]) {
			const at = field.replace("--ambient-", "");
			out[`the field at ${at}`] = g(field);
			out[`a hovered tab on ${at}`] = over(g("--glass-fill"), g(field));
			out[`the selected tab on ${at}`] = over(g("--glass-fill-strong"), g(field));
		}
		return out;
	};
	for (const [fg, min, layer] of PAIRS) {
		const cells = ([["light", light], ["dark", dark]] as const).map(([theme, tokens]) => {
			const [ratio, ground] = Object.entries(strip(tokens))
				.map(([name, on]) => [contrast(rgba(tokens, fg), layer ? over(rgba(tokens, layer), on) : on), name] as const)
				.sort((a, b) => a[0] - b[0])[0]!;
			assert.ok(ratio >= min, `${theme}: ${fg}${layer ? ` on ${layer}` : ""} on ${ground} is ${ratio.toFixed(2)}, needs ${min}`);
			return `${ratio.toFixed(2)} (${ground})`;
		});
		// The README's strip table is copied from these lines.
		t.diagnostic(`| \`${fg}\`${layer ? ` on \`${layer}\`` : ""}${min === 3 ? " (3:1)" : ""} | ${cells.join(" | ")} |`);
	}
	// The list's "Finished" word, in --build on its float pane (the other words there are covered above).
	const cells = ([["light", light], ["dark", dark]] as const).map(([theme, tokens]) => {
		const g = (name: string) => rgba(tokens, name);
		const pane = over(g("--glass-fill-modal"), g("--ambient-base"));
		const [ratio, ground] = Object.entries({ "a float pane": pane, "its sheen": over(g("--glass-sheen"), pane), "--surface-solid-raised": g("--surface-solid-raised") })
			.map(([name, on]) => [contrast(g("--build"), on), name] as const)
			.sort((a, b) => a[0] - b[0])[0]!;
		assert.ok(ratio >= 4.5, `${theme}: --build on ${ground} is ${ratio.toFixed(2)}, needs 4.5`);
		return `${ratio.toFixed(2)} (${ground})`;
	});
	t.diagnostic(`| \`--build\` on the list | ${cells.join(" | ")} |`);
});

test("worker window: every colour on a diff's added and removed lines and on their changed words meets WCAG 2.2 AA, light and dark, Reduce transparency included", (t) => {
	// A line's fill lies on --code-ground in the modal; a changed word's mark lies on its line's fill (DiffView.md).
	for (const [fill, mark] of [["--diff-add", "--diff-add-word"], ["--diff-del", "--diff-del-word"]] as const) {
		for (const [on, layers] of [[fill, [fill]], [mark, [fill, mark]]] as const) {
			for (const fg of ["--ink", "--ink-muted", "--build", "--danger"]) {
				const cells = ([["light", light], ["dark", dark]] as const).map(([theme, tokens]) => {
					const g = (name: string) => rgba(tokens, name);
					const pane = over(g("--glass-fill-modal"), g("--ambient-base"));
					const under = { "the modal": pane, "its sheen": over(g("--glass-sheen"), pane), "--surface-solid-raised": g("--surface-solid-raised") };
					const [ratio, ground] = Object.entries(under)
						.map(([name, base]) => [contrast(g(fg), layers.reduce((acc, layer) => over(g(layer), acc), over(g("--code-ground"), base))), name] as const)
						.sort((a, b) => a[0] - b[0])[0]!;
					assert.ok(ratio >= 4.5, `${theme}: ${fg} on ${on} over ${ground} is ${ratio.toFixed(2)}, needs 4.5`);
					return `${ratio.toFixed(2)} (${ground})`;
				});
				// DiffView.md's contrast table is copied from these lines.
				t.diagnostic(`| \`${fg}\` on \`${on}\` | ${cells.join(" | ")} |`);
			}
		}
	}
});

test("chat previews: a diff's lines, their marks and the sticky top line meet WCAG 2.2 AA on every ground, light and dark", (t) => {
	// A diff line is its tint over --code-ground over the column (or a solid surface); a changed word adds its mark.
	// The sticky top line is --glass-fill over --ambient-base. Each pair counts its worst ground.
	const PAIRS: [string, string[]][] = [
		["--ink", ["--code-ground", "--diff-add"]],
		["--ink-muted", ["--code-ground", "--diff-add"]],
		["--ink", ["--code-ground", "--diff-del"]],
		["--ink-muted", ["--code-ground", "--diff-del"]],
		["--ink", ["--code-ground", "--diff-add", "--diff-add-mark"]],
		["--ink", ["--code-ground", "--diff-del", "--diff-del-mark"]],
		["--build", ["--code-ground", "--diff-add"]],
		["--danger", ["--code-ground", "--diff-del"]],
	];
	for (const [fg, layers] of PAIRS) {
		const cells = ([["light", light], ["dark", dark]] as const).map(([theme, tokens]) => {
			const [ratio, ground] = Object.entries(grounds(tokens))
				.map(([name, on]) => [contrast(rgba(tokens, fg), layers.reduce((under, layer) => over(rgba(tokens, layer), under), on)), name] as const)
				.sort((a, b) => a[0] - b[0])[0]!;
			assert.ok(ratio >= 4.5, `${theme}: ${fg} on ${layers.join(" + ")} over ${ground} is ${ratio.toFixed(2)}, needs 4.5`);
			return `${ratio.toFixed(2)} (${ground})`;
		});
		t.diagnostic(`| \`${fg}\` on ${layers.slice(1).map((l) => `\`${l}\``).join(" + ")} | ${cells.join(" | ")} |`);
	}
	// An open file's counts are on it too.
	for (const fg of ["--ink", "--ink-muted", "--build", "--danger"]) {
		const cells = ([["light", light], ["dark", dark]] as const).map(([theme, tokens]) => {
			const ratio = contrast(rgba(tokens, fg), over(rgba(tokens, "--glass-fill"), rgba(tokens, "--ambient-base")));
			assert.ok(ratio >= 4.5, `${theme}: ${fg} on the sticky top line is ${ratio.toFixed(2)}, needs 4.5`);
			return ratio.toFixed(2);
		});
		t.diagnostic(`| \`${fg}\` on the sticky top line | ${cells.join(" | ")} |`);
	}
});

test("settings: a segmented control and the section list meet WCAG 2.2 AA, light and dark, Reduce transparency included", (t) => {
	// A list on the page has no fill of its own, so its text is on the column the first test covers. New here is
	// --float-selected and --float-hover on a column: the current section, a quiet choice and a hovered row.
	const under = (tokens: Record<string, string>) => {
		const g = (name: string) => rgba(tokens, name);
		const out: Record<string, Rgba> = { "--surface-solid": g("--surface-solid"), "--surface-solid-raised": g("--surface-solid-raised") };
		for (const field of ["--ambient-base", "--ambient-pool-cool", "--ambient-pool-glow"]) {
			const column = over(g("--glass-fill"), g(field));
			out[`a column on ${field.replace("--ambient-", "")}`] = column;
			out[`its sheen on ${field.replace("--ambient-", "")}`] = over(g("--glass-sheen"), column);
		}
		return out;
	};
	for (const fill of ["--float-selected", "--float-hover"]) {
		for (const [fg, min] of [["--ink", 4.5], ["--ink-muted", 4.5], ["--focus", 3]] as const) {
			const cells = ([["light", light], ["dark", dark]] as const).map(([theme, tokens]) => {
				const [ratio, ground] = Object.entries(under(tokens))
					.map(([name, on]) => [contrast(rgba(tokens, fg), over(rgba(tokens, fill), on)), name] as const)
					.sort((a, b) => a[0] - b[0])[0]!;
				assert.ok(ratio >= min, `${theme}: ${fg} on ${fill} over ${ground} is ${ratio.toFixed(2)}, needs ${min}`);
				return `${ratio.toFixed(2)} (${ground})`;
			});
			// The README's settings table is copied from these lines.
			t.diagnostic(`| \`${fg}\` on \`${fill}\`${min === 3 ? " (3:1)" : ""} | ${cells.join(" | ")} |`);
		}
	}
});

test("settings: the page's sizes and type are tokens, with the boards' values", () => {
	const want = {
		"--size-setting-row": "52px", "--size-select-min": "148px", "--size-row-menu": "160px", "--size-row-menu-wide": "240px",
		"--size-server-form": "520px", "--size-mail-label": "56px", "--size-away": "88px", "--size-setting-copy": "60ch",
		"--size-setting-note": "64ch", "--radius-segment": "7px", "--space-segment": "10px", "--type-detail": "400 12px/16px var(--font-sans)",
	};
	assert.deepEqual(Object.fromEntries(Object.keys(want).map((name) => [name, light[name]])), want);
});

import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// The one place that reads CSS as text. These are bans over a whole file; how a part looks is checked in test/ui/composer/.
const MOTION = "@media (prefers-reduced-motion: reduce)", SOLID = "@media (prefers-reduced-transparency: reduce)";

for (const file of ["app.css", "strip.css"]) test(`${file}: colours only from tokens.css, motion only on its durations, and everything that moves stops with Reduce motion`, () => {
	const css = readFileSync(new URL(`./${file}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
	assert.ok(css.includes(SOLID) && css.includes(MOTION));
	assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b(?![^{};]*\{)|rgba?\(|hsla?\(/i);
	const parts = (selector: string) => selector.trim().split(/,\n\s*/).map((part) => part.replace(/\s+/g, " "));
	const moving = [...css.slice(0, css.indexOf(MOTION)).matchAll(/([^{};]+)\{([^{}]*)\}/g)]
		.map(([, selector, body]) => ({ selector: selector!.trim(), values: [...body!.matchAll(/\b(?:transition|animation):\s*([^;]+);/g)].map((m) => m[1]!).filter((v) => v !== "none") }))
		.filter(({ values }) => values.length > 0);
	assert.ok(moving.length > 0, "the check finds what moves");
	const still = new Set([...css.slice(css.indexOf(MOTION)).matchAll(/([^{};]+)\{[^{}]*\}/g)].flatMap(([, selector]) => parts(selector!)));
	for (const { selector, values } of moving) {
		for (const value of values) assert.doesNotMatch(value, /(?<![\w-])\d*\.?\d+m?s\b/, `${selector}: ${value}`);
		// First run's folder is stopped as a whole, not part by part.
		for (const part of parts(selector).map((p) => p.replace(/^(\.first-run\[data-arriving\]) \.folder-\w+$/, "$1 .folder > div"))) assert.ok(still.has(part), `${part} moves, and Reduce motion doesn't stop it`);
	}
});

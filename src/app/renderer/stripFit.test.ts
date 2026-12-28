import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ADD_SLOT, END_ARROW, END_WITH_WORDS, fitTabs, GEAR_SLOT, projectsSummary, SLIM_UNDER, SLOT, TAB_MAX, WINDOW_BUTTONS } from "./stripFit.ts";

const fit = (width: number, count: number, selected = 0, text = false, fullScreen = false) => fitTabs({ width, count, selected, text, fullScreen });

test("fit: at 1,440 px three tabs are 212 px and wide; with words the button takes 168 px, else 48", () => {
	assert.deepEqual(fit(1440, 3), { shown: [0, 1, 2], width: 212, slim: false });
	// room 1440 − 76 − 32 − 48 − 32 = 1252: ⌊1256 / 140⌋ = 8 fit; a ninth gives the button words, and 168 px fits 8.
	assert.deepEqual(fit(1440, 8).shown.length, 8);
	assert.deepEqual(fit(1440, 8).width, Math.floor((1252 - 4 * 7) / 8));
	assert.deepEqual(fit(1440, 10).shown, [0, 1, 2, 3, 4, 5, 6, 7]);
	assert.deepEqual(fit(1440, 9, 0, true).shown.length, 8, "closed tabs give the button words");
	assert.deepEqual(fit(1440, 12, 0, false, true).shown.length, 8, "full screen: 60 px back, still 8");
});

test("fit: at 900 px six tabs don't fit: four show, slim", () => {
	// room 900 − 76 − 32 − 168 − 32 = 592: ⌊596 / 140⌋ = 4, each ⌊(592 − 12) / 4⌋ = 145 px.
	assert.deepEqual(fit(900, 6), { shown: [0, 1, 2, 3], width: 145, slim: true });
	assert.deepEqual(fit(900, 3), { shown: [0, 1, 2], width: TAB_MAX, slim: false }, "234 px of room each, capped at 212");
	assert.deepEqual(fit(900, 4, 0, true), { shown: [0, 1, 2, 3], width: 145, slim: true });
});

test("fit: the selected tab is always shown, taking the last slot", () => {
	assert.deepEqual(fit(900, 12, 11).shown, [0, 1, 2, 11]);
	assert.deepEqual(fit(900, 12, 3).shown, [0, 1, 2, 3], "already among them");
	assert.deepEqual(fit(900, 12, 7).shown, [0, 1, 2, 7]);
	assert.deepEqual(fit(1440, 30, 29).shown, [0, 1, 2, 3, 4, 5, 6, 29]);
	assert.deepEqual(fit(900, 0), { shown: [], width: 0, slim: false });
	assert.deepEqual(fit(400, 3, 2).shown, [2], "too narrow for one slot: the selected tab still shows");
});

test("summary: every form, and just the arrow with nothing to say", () => {
	assert.deepEqual(projectsSummary({ needs: 0, more: 0, background: 0 }), { needs: "", words: "", name: "Projects" });
	assert.deepEqual(projectsSummary({ needs: 1, more: 0, background: 0 }), { needs: "1 needs you", words: "", name: "Projects, 1 needs you" });
	assert.deepEqual(projectsSummary({ needs: 2, more: 0, background: 0 }).needs, "2 need you");
	assert.deepEqual(projectsSummary({ needs: 0, more: 2, background: 0 }), { needs: "", words: "2 more", name: "Projects, 2 more" });
	assert.deepEqual(projectsSummary({ needs: 0, more: 0, background: 1 }), { needs: "", words: "1 working in background", name: "Projects, 1 working in background" });
	assert.deepEqual(projectsSummary({ needs: 1, more: 2, background: 1 }), {
		needs: "1 needs you", words: "2 more · 1 working in background", name: "Projects, 1 needs you, 2 more, 1 working in background",
	});
});

test("fit: the numbers are ProjectTabs.md's and the tokens'", () => {
	const spec = readFileSync(new URL("../../../docs/design/components/ProjectTabs.md", import.meta.url), "utf8");
	for (const [n, what] of [[WINDOW_BUTTONS, "window buttons"], [ADD_SLOT, "+"], [END_WITH_WORDS, "end, with words"], [END_ARROW, "end, arrow only"], [GEAR_SLOT, "gear"], [SLOT, "slot"]] as const) {
		assert.match(spec, new RegExp(`\\| ${what.replace("+", "\\+")} \\| ${n} px`), what);
	}
	assert.ok(spec.includes("`src/app/renderer/stripFit.ts`") && !spec.includes("`strip.ts`"), "the spec names stripFit.ts");
	const tokens = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
	assert.ok(tokens.includes(`--size-window-buttons: ${WINDOW_BUTTONS}px;`) && tokens.includes(`--size-tab-max: ${TAB_MAX}px;`) && tokens.includes(`--size-tab-min: ${SLOT - 4}px;`));
	assert.ok(readFileSync(new URL("./strip.css", import.meta.url), "utf8").includes(`@container (width < ${SLIM_UNDER}px)`));
});

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { dateFormat, planThreadName, threadLabel, when } from "./labels.ts";

const MORNING = "2026-12-10T09:05:00Z";
const AFTERNOON = "2026-12-10T16:10:00Z";

test("a 12-hour locale shows no leading zero (F1)", () => {
	const format = dateFormat("en-US", "UTC");
	assert.equal(when(MORNING, format), "Dec 10, 9:05 AM");
	assert.equal(when(AFTERNOON, format), "Dec 10, 4:10 PM");
});

test("a 24-hour locale keeps its two-digit hour", () => {
	const format = dateFormat("en-GB", "UTC");
	assert.equal(when(MORNING, format), "10 Dec, 09:05");
	assert.equal(when(AFTERNOON, format), "10 Dec, 16:10");
});

test("a time that isn't a date shows nothing", () => {
	assert.equal(when("not a date"), "");
});

test("a plan names its thread without the thread's date (F7)", () => {
	assert.equal(planThreadName({ cli: "codex", mode: "discuss" }), "Codex · Discuss");
	assert.equal(planThreadName({ cli: "claude", mode: "plan", title: "Hello script" }), "Hello script");
	assert.equal(planThreadName(undefined), "an unsaved thread");
});

test("the thread list still dates an untitled thread", () => {
	const label = threadLabel({ cli: "claude", mode: "plan", lastActiveAt: AFTERNOON });
	assert.match(label, /^Claude Code · Plan · \S/);
	assert.equal(threadLabel({ cli: "claude", mode: "plan", title: "Hello script", lastActiveAt: AFTERNOON }), "Hello script");
});

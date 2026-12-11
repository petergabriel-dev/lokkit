import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildState, dateFormat, MODE_LABELS, MODE_LIMITS, planThreadName, setupWarning, threadLabel, when, type BuildProgress } from "./labels.ts";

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

test("a Build thread's label shows its progress, and its state is one phrase", () => {
	const build: BuildProgress = { done: 2, total: 7, ready: false, status: "active" };
	assert.equal(threadLabel({ cli: "claude", mode: "build", lastActiveAt: AFTERNOON, build }), "Claude Code · Build · 2/7");
	assert.equal(threadLabel({ cli: "codex", mode: "build", title: "Socket guard", lastActiveAt: AFTERNOON, build }), "Socket guard · 2/7");
	assert.equal(planThreadName({ cli: "codex", mode: "build" }), "Codex · Build");

	assert.equal(buildState(build, true), "", "running, with nothing to report");
	assert.equal(buildState(build, false), "paused");
	const done = { ...build, done: 7, ready: true };
	assert.equal(buildState(done, true), "ready to review");
	assert.equal(buildState(done, false), "ready to review", "what the user can do comes before paused");
	// The agent's question comes first, running or not; an ended Build says only how it ended.
	assert.equal(buildState({ ...done, needsUser: { reason: "Which table?" } }, true), "needs you");
	assert.equal(buildState({ ...build, needsUser: { reason: "Which table?" } }, false), "needs you");
	assert.equal(buildState({ ...done, status: "merged" }, false), "merged");
	assert.equal(buildState({ ...build, status: "discarded", needsUser: { reason: "x" } }, true), "discarded");
});

test("every mode has a label and says what it can change", () => {
	assert.deepEqual(MODE_LABELS, { discuss: "Discuss", plan: "Plan", build: "Build" });
	assert.deepEqual(MODE_LIMITS, { discuss: "read-only: can't change the project", plan: "read-only: can't change the project", build: "can change only its worktree" });
});

test("a setup command that failed or timed out gives a warning line, and a clean one none", () => {
	assert.equal(setupWarning(undefined), undefined);
	assert.equal(setupWarning({ exit: 0, timedOut: false }), undefined);
	assert.equal(setupWarning({ exit: 1, timedOut: false }), "Setup command failed (exit 1). See Review.");
	assert.equal(setupWarning({ exit: null, timedOut: false }), "Setup command failed. See Review.");
	assert.equal(setupWarning({ exit: null, timedOut: true }), "Setup command ran past its time limit and was stopped. See Review.");
});

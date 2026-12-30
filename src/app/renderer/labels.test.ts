import { strict as assert } from "node:assert";
import { test } from "node:test";
import { isAgentSettings } from "../main/git.ts";
import * as labels from "./labels.ts";
import { dayOf, ago, buildState, buildWords, BUILD_STATE_WORDS, duration, CHECKOUT_LABELS, checkoutWait, conversationName, dateFormat, MODE_LABELS, MODE_LIMITS, noteWhen, offerWait, planChangeLine, planStatus, planThreadName, reviewSummary, setupWarning, threadLabel, when, type BuildProgress } from "./labels.ts";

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

test("dayOf: Today, Yesterday, then the date in the user's own format, on the user's calendar", () => {
	const at = (iso: string, zone: string, locale = "en-US", now = "2026-12-30T02:00:00Z") => dayOf(iso, new Date(now), locale, zone);
	// 2 AM in London is still the evening before in Los Angeles.
	assert.deepEqual(["2026-12-30T01:00:00Z", "2026-12-29T09:00:00Z", "2026-12-28T09:00:00Z"].map((iso) => at(iso, "Europe/London")), ["Today", "Yesterday", "Dec 28"]);
	assert.deepEqual(["2026-12-30T01:00:00Z", "2026-12-29T09:00:00Z", "2026-12-28T09:00:00Z"].map((iso) => at(iso, "America/Los_Angeles")), ["Today", "Today", "Yesterday"]);
	assert.deepEqual([at("2026-12-24T09:00:00Z", "UTC", "en-GB"), at("2025-12-24T09:00:00Z", "UTC", "en-GB")], ["24 Dec", "24 Dec 2025"]);
	assert.equal(at("2026-12-31T09:00:00Z", "UTC"), "Today", "a commit from a clock that is ahead");
	assert.equal(at("no date", "UTC"), "");
});

test("ago: minutes for the last hour, hours today, then Yesterday, the day, and the year when it isn't this one", () => {
	const at = (iso: string, now = "2026-12-23T15:00:00Z", locale = "en-US", zone = "UTC") => ago(iso, new Date(now), locale, zone);
	assert.equal(at("2026-12-23T14:59:01Z"), "Just now");
	assert.equal(at("2026-12-23T15:00:00Z"), "Just now");
	assert.equal(at("2026-12-24T09:00:00Z"), "Just now", "a future time, as after the clock was set back");
	assert.equal(at("2026-12-23T14:59:00Z"), "1 minute ago");
	assert.equal(at("2026-12-23T14:55:00Z"), "5 minutes ago");
	assert.equal(at("2026-12-23T14:00:01Z"), "59 minutes ago");
	assert.equal(at("2026-12-23T14:00:00Z"), "1 hour ago");
	assert.equal(at("2026-12-23T12:30:00Z"), "2 hours ago");
	assert.equal(at("2026-12-23T00:00:00Z"), "15 hours ago");
	assert.equal(at("2026-12-22T23:59:00Z"), "Yesterday");
	assert.equal(at("2026-12-22T00:00:00Z"), "Yesterday");
	assert.equal(at("2026-12-21T23:59:59Z"), "Dec 21");
	assert.equal(at("2026-12-18T10:00:00Z"), "Dec 18");
	assert.equal(at("2026-01-01T00:00:00Z"), "Jan 1");
	assert.equal(at("2025-12-31T23:59:59Z"), "Dec 31, 2025");
	assert.equal(at("2025-12-18T10:00:00Z"), "Dec 18, 2025");
	// Across midnight: minutes first, then the calendar day, not 24 hours.
	assert.equal(at("2026-12-22T23:50:00Z", "2026-12-23T00:10:00Z"), "20 minutes ago");
	assert.equal(at("2026-12-22T22:50:00Z", "2026-12-23T00:10:00Z"), "Yesterday");
	// The new year: yesterday is still yesterday, and the day before has its year.
	assert.equal(at("2025-12-31T12:00:00Z", "2026-01-01T09:00:00Z"), "Yesterday");
	assert.equal(at("2025-12-30T12:00:00Z", "2026-01-01T09:00:00Z"), "Dec 30, 2025");
	// The day is the user's own, also when the clocks change (March 8, 2026 has 23 hours in New York).
	assert.equal(at("2026-12-23T04:00:00Z", undefined, undefined, "America/New_York"), "Yesterday");
	assert.equal(at("2026-03-08T04:30:00Z", "2026-03-09T03:30:00Z", undefined, "America/New_York"), "Yesterday");
	assert.equal(at("2026-12-18T10:00:00Z", undefined, "en-GB"), "18 Dec");
	for (const bad of ["", "x", "2026-99-99"]) assert.equal(at(bad), "");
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
	// M10a T14: a conversation is named so, and says it claims the checkout before editing.
	assert.deepEqual(MODE_LABELS, { plan: "Plan", build: "Build", home: "Conversation" });
	assert.deepEqual(MODE_LIMITS, {
		plan: "full access: told not to change the project", build: "full access: told to stay in its worktree",
		home: "full access: claims the checkout before editing; you commit",
	});
	assert.deepEqual(CHECKOUT_LABELS, { holds: "Holds the checkout", waits: "Waiting for the checkout" });
	assert.equal(conversationName({ cli: "codex", title: "Importer", lastActiveAt: "" }), "Importer");
	assert.match(conversationName({ cli: "claude", lastActiveAt: "2026-12-19T10:00:00.000Z" }), /^Claude Code · \S/);
});

test("a setup command that failed or timed out gives a warning line, and a clean one none", () => {
	assert.equal(setupWarning(undefined), undefined);
	assert.equal(setupWarning({ exit: 0, timedOut: false }), undefined);
	assert.equal(setupWarning({ exit: 1, timedOut: false }), "Setup command failed (exit 1). See Review.");
	assert.equal(setupWarning({ exit: null, timedOut: false }), "Setup command failed. See Review.");
	assert.equal(setupWarning({ exit: null, timedOut: true }), "Setup command ran past its time limit and was stopped. See Review.");
});

test("a waiting plan change is the Build's state, and its line says where it stands", () => {
	const build: BuildProgress = { done: 2, total: 7, ready: false, status: "active", needsUser: { reason: "x" } };
	const change = { reason: "Task 3 needs a new table.", delivered: false };
	assert.equal(buildState({ ...build, planChange: change }, true), "plan change", "before needs you: nothing moves until the user decides");
	assert.equal(buildState({ ...build, planChange: change }, false), "plan change");
	assert.equal(buildState({ ...build, status: "merged", planChange: change }, false), "merged");

	assert.deepEqual(planChangeLine(change), { kind: "planner", text: "Plan change proposed: Task 3 needs a new table. Waiting for the planner's revision; the planner may be asking you a question in its session." });
	assert.deepEqual(planChangeLine({ ...change, delivered: true, reason: "Split\u001b[2Jtask 4" }), { kind: "planner", text: "Plan change proposed: Split [2Jtask 4. Waiting for the planner's revision; the planner may be asking you a question in its session." }, "agent text is plain");
	assert.deepEqual(planChangeLine({ ...change, delivered: true, revision: "p-2" }), { kind: "revision", text: "The planner revised the plan." });
	assert.deepEqual(planChangeLine({ ...change, delivered: true, error: "The planner's thread is open in another window.\n" }), { kind: "failed", text: "Lokkit couldn't open the planner: The planner's thread is open in another window. " });
});

test("an active plan's status says what its Build waits for, and a revision says it waits for approval", () => {
	const build = { done: 2, total: 7, ready: false, status: "active" as const };
	const active = { status: "active" as const };
	assert.equal(planStatus(active, { ...build, live: true }, false), "Building · 2/7");
	assert.equal(planStatus(active, build, false), "Paused · 2/7");
	assert.equal(planStatus(active, { ...build, live: true, needsUser: { reason: "x" } }, false), "Needs you · 2/7");
	assert.equal(planStatus(active, { ...build, live: true, planChange: { reason: "x", delivered: true } }, false), "Plan change · 2/7");
	assert.equal(planStatus(active, { ...build, done: 3, total: 3, ready: true }, false), "Ready to review · 3/3");
	assert.equal(planStatus({ status: "draft" }, undefined, true), "Revision for a Build · waiting for your approval");
	assert.equal(planStatus({ status: "draft", buildRequest: { cli: "codex" } }, undefined, false), "Build requested · Codex");
	assert.equal(planStatus({ status: "completed" }, { ...build, status: "merged", mergedAt: AFTERNOON }, false, dateFormat("en-US", "UTC")), "Built · merged Dec 10, 4:10 PM");
	assert.equal(planStatus({ status: "draft" }, undefined, false), "Draft");
	assert.equal(planStatus({ status: "cleared" }, undefined, false), "Cleared");
});

test("the Review bar's sentence: how it merges, the index Lokkit rebuilds and any shared decision number; a refusal is a short line", () => {
	const review = { baseBranch: "main", commits: [1, 2, 3] };
	assert.equal(reviewSummary({ ...review, merge: { kind: "ff", regenerate: false, duplicateAdrs: [] } }), "3 commits, ready to go into main");
	assert.equal(reviewSummary({ ...review, baseBranch: "trip-planner", merge: { kind: "merge", regenerate: false, duplicateAdrs: [] } }), "3 commits. trip-planner has moved, so Lokkit will make a merge commit.", "a piece of a feature (ADR-0050)");
	assert.equal(reviewSummary({ ...review, commits: [1], merge: { kind: "ff", regenerate: true, duplicateAdrs: [] } }), "1 commit, ready to go into main. Lokkit will rebuild the decisions index.");
	assert.equal(reviewSummary({ ...review, merge: { kind: "merge", regenerate: false, duplicateAdrs: [] } }), "3 commits. main has moved, so Lokkit will make a merge commit.");
	assert.equal(reviewSummary({ ...review, commits: [1], merge: { kind: "merge", regenerate: true, duplicateAdrs: ["ADR-0019", "ADR\u00070020"] } }),
		"1 commit. main has moved, so Lokkit will make a merge commit. Lokkit will rebuild the decisions index. ADR-0019, ADR 0020 would be used by two decision records: renumber one afterwards.");
	assert.equal(reviewSummary({ ...review, merge: { refused: "It conflicts with main." } }), "Can't merge yet. See why above.");
	assert.equal(reviewSummary({ ...review, merge: { refused: "Merge refused.", uncommitted: true } }), "Merge refused. Commit the changes above first.");
});

test("M8b T13: a Code thread is named and labelled as the other modes, with its current agent", () => {
	assert.equal(threadLabel({ cli: "codex", mode: "code", lastActiveAt: AFTERNOON }), `Codex · Code · ${when(AFTERNOON)}`);
	assert.equal(threadLabel({ cli: "claude", mode: "code", title: "Rename helper", lastActiveAt: AFTERNOON }), "Rename helper");
	assert.equal(planThreadName({ cli: "claude", mode: "code" }), "Claude Code · Code");
});

test("duration: just now under a minute, minutes under an hour, then whole hours", () => {
	const MIN = 60_000;
	assert.deepEqual([0, 59_999, -5].map(duration), ["just now", "just now", "just now"], "a clock set back reads as just now");
	assert.deepEqual([MIN, 12 * MIN + 30_000, 59 * MIN].map(duration), ["1 min", "12 min", "59 min"]);
	assert.deepEqual([60 * MIN, 119 * MIN, 26 * 60 * MIN].map(duration), ["1 h", "1 h", "26 h"]);
});

test("noteWhen: Today or Yesterday with the locale's clock, then when()'s day and time", () => {
	const at = (iso: string, locale = "en-GB") => noteWhen(iso, new Date("2026-12-27T15:00:00Z"), locale, "UTC");
	assert.equal(at("2026-12-27T14:02:00Z"), "Today, 14:02");
	assert.equal(at("2026-12-27T09:05:00Z"), "Today, 09:05");
	assert.equal(at("2026-12-27T14:02:00Z", "en-US"), "Today, 2:02 PM");
	assert.equal(at("2026-12-26T23:59:00Z"), "Yesterday, 23:59");
	assert.equal(at("2026-12-25T10:00:00Z", "en-US"), "Dec 25, 10:00 AM");
	assert.equal(at("not a date"), "");
});

test("Orders T14: a finished Build's words with its order: Done (open, next, checks), Waiting for you (waits, away, dirty), Ready to review (stopped); planStatus says the same", () => {
	const ready = { done: 3, total: 3, ready: true, status: "active" as const };
	const active = { status: "active" as const };
	const words = { open: "Done", next: "Done", checks: "Done", waits: "Waiting for you", away: "Waiting for you", dirty: "Waiting for you", stopped: "Ready to review" } as const;
	for (const [phase, word] of Object.entries(words) as [keyof typeof words, string][]) {
		assert.equal(buildWords("ready to review", phase), word, phase);
		assert.equal(planStatus(active, { ...ready, order: phase }, false), `${word} · 3/3`, phase);
	}
	assert.equal(planStatus(active, { ...ready, order: undefined }, false), "Ready to review · 3/3", "no order: unchanged");
	// Only a finished Build's words change: building, needing you or paused under an order read as they did.
	assert.equal(planStatus(active, { ...ready, done: 2, ready: false, live: true, order: "open" }, false), "Building · 2/3");
	assert.equal(planStatus(active, { ...ready, done: 2, ready: false, live: true, needsUser: { reason: "x" }, order: "stopped" }, false), "Needs you · 2/3");
	// The line (ADR-0048): where it stands, also while its agent is at work; Lokkit's own update closes its session, and it's still done.
	const words48 = (phase: "line" | "behind" | "update" | "conflict") => (["ready to review", "", "paused", "needs you", "plan change"] as const).map((state) => buildWords(state, phase));
	assert.deepEqual(words48("line"), ["Next to merge", "Next to merge", "Paused", "Needs you", "Plan change"]);
	assert.deepEqual(words48("behind"), ["Waits to merge", "Waits to merge", "Paused", "Needs you", "Plan change"]);
	assert.deepEqual(words48("conflict"), ["Fixing a conflict", "Fixing a conflict", "Paused", "Needs you", "Plan change"]);
	assert.deepEqual(words48("update"), ["Done", "Building", "Done", "Needs you", "Plan change"]);
	// get_work's words stay as they are.
	assert.equal(BUILD_STATE_WORDS["ready to review"], "Ready to review");
});

test("a merge, a docs setup and a commit that wait say that Lokkit is switching branches", () => {
	const build = "b-0123456789ab", offer = "o-0123456789ab";
	const checkout = { waiting: [], merges: [build], docs: true as const, commits: [offer], holder: { lokkit: "switch" as const } };
	assert.deepEqual(checkoutWait(checkout, { build }), { name: "Lokkit", line: "Lokkit is switching branches. This merge starts when it ends; nothing has changed yet." });
	assert.deepEqual(checkoutWait(checkout, { docs: true }), { name: "Lokkit", line: "Lokkit is switching branches. This setup starts when it ends; nothing has changed yet." });
	assert.deepEqual(offerWait(checkout, offer), { line: "Lokkit is switching branches. The commit goes in when it ends; nothing has changed yet." });
});

test("everything that waits says that Lokkit is pulling, or committing from the pane", async () => {
	const { switchWait } = await import("./labels.ts");
	const build = "b-0123456789ab", offer = "o-0123456789ab";
	const waits = (lokkit: "pull" | "commit") => {
		const checkout = { waiting: [], merges: [build], docs: true as const, commits: [offer], holder: { lokkit } };
		return [checkoutWait(checkout, { build })!.line, checkoutWait(checkout, { docs: true })!.line, offerWait(checkout, offer)!.line, switchWait({ to: "map-tiles", isNew: false, commits: false }, checkout.holder).when];
	};
	assert.deepEqual(waits("pull"), [
		"Lokkit is pulling new commits. This merge starts when it ends; nothing has changed yet.", "Lokkit is pulling new commits. This setup starts when it ends; nothing has changed yet.",
		"Lokkit is pulling new commits. The commit goes in when it ends; nothing has changed yet.", "when Lokkit has pulled.",
	]);
	assert.deepEqual([waits("commit")[0], waits("commit")[3]], ["Lokkit is committing. This merge starts when it ends; nothing has changed yet.", "when Lokkit has committed."]);
});

test("switch: how many files come along, for none, one, several and more than Lokkit counts", async () => {
	const { comeAlong, countOf, othersComeAlong, wayWords } = await import("./labels.ts");
	assert.deepEqual([0, 1, 2, 5000, 5001].map(comeAlong), [undefined, "Your uncommitted file comes along.", "Your 2 uncommitted files come along.", "Your 5000 uncommitted files come along.", "Your 5000+ uncommitted files come along."]);
	assert.deepEqual([0, 1, 2, 5001].map(othersComeAlong), [undefined, "Your other uncommitted file doesn't clash and comes along.", "Your other 2 uncommitted files don't clash and come along.", "Your other 5000+ uncommitted files don't clash and come along."]);
	assert.deepEqual([1, 5000, 5001].map(countOf), ["1", "5000", "5000+"]);
	assert.match(wayWords({ to: "map-tiles", total: 6000 }, "main")[0]!, /^map-tiles has its own version of 5000\+ files you/);
	assert.match(wayWords({ to: "map-tiles", total: 6000, ignored: { path: "a.log", count: 6000 } }, "main")[0]!, /^map-tiles has its own a\.log and 5000\+ more, which/);
});

test("the commit, the push and the pull: the words for 0, 1, several and more than Lokkit counts", () => {
	assert.deepEqual([0, 1, 2, 5001].map((n) => labels.counted(n, "file")), ["0 files", "1 file", "2 files", "5000+ files"]);
	assert.deepEqual([1, 200].map(labels.committedFiles), ["Committed 1 file", "Committed 200 files"]);
	assert.deepEqual([undefined, 1, 1200].map((n) => labels.syncWords("push", n, "tide", "GitHub")), [{ text: "Push", name: "Push tide to GitHub" }, { text: "Push 1", name: "Push 1 commit to GitHub" }, { text: "Push 1200", name: "Push 1200 commits to GitHub" }]);
	assert.deepEqual(labels.syncWords("pull", 3, "tide", "upstream"), { text: "Pull 3", name: "Pull 3 commits from upstream" });
	assert.deepEqual([labels.syncTitle("push", "main", "GitHub"), labels.syncTitle("pull", "main", "GitHub")], ["Push main to GitHub", "Pull into main"]);
	const holder = { thread: "t", name: "Launch\n2.4" };
	assert.deepEqual(labels.workWait({ doing: "commit", count: 1 }, false, holder), { what: "Committing 1 file", when: "when Launch 2.4 stops editing." });
	assert.deepEqual(labels.workWait({ doing: "pull", count: 3 }, false, { lokkit: "switch" }), { what: "Pulling 3 commits", when: "when Lokkit has switched branches." });
	assert.deepEqual(labels.workWait({ doing: "pull", count: 3 }, true, undefined), { what: "Committing, then pulling", when: "when the checkout is free." });
	assert.deepEqual([{ ok: false as const, behind: true as const }, { ok: false as const, cannot: "lfs" as const }, { ok: false as const, error: "Nothing was sent." }].map((result) => labels.pushStopped(result, "upstream")), ["Nothing was sent: upstream has new commits.", "Lokkit can't push this project.", "Nothing was sent."]);
});

test("the pull's and the push's other words: files in the way, a clash, the sign-in, and a command with no name a shell could read", () => {
	assert.deepEqual([undefined, 0, 1, 2].map((n) => labels.inTheWay(n, "main")), ["Nothing was pulled: files on main are in the way.", "Nothing was pulled: files on main are in the way.", "Committed 1 file on main. Nothing was pulled: files on main are in the way.", "Committed 2 files on main. Nothing was pulled: files on main are in the way."]);
	assert.deepEqual([1, 2, 4].map((total) => labels.clashed({ files: ["a.ts", "b.ts"], total }, "GitHub")), ["You and GitHub both changed a.ts.", "You and GitHub both changed a.ts and 1 more file.", "You and GitHub both changed a.ts and 3 more files."]);
	const asked = (total: number) => labels.askToMerge("main", { files: ["src/a.ts", "@b.ts", "/c d.ts", "e.ts"].slice(0, total), total });
	assert.deepEqual([1, 2, 3, 4, 13].map(asked), ["src/a.ts", "src/a.ts and @b.ts", "src/a.ts, @b.ts and /c d.ts", "src/a.ts, @b.ts, /c d.ts and 1 more file", "src/a.ts, @b.ts, /c d.ts and 10 more files"].map((files) => `Pull main and merge the two versions of ${files}. Show me the result before you commit.`));
	// The same files that git.ts keeps out of every commit Lokkit makes.
	for (const path of [".claude/settings.json", ".CLAUDE/Settings.JSON", ".claude/settings.local.json", ".codex", ".codex/rules/x.rules", ".claude", "a/b/.claude/settings.json", ".claude/commands/x.md", ".claude/settings.json.bak", ".codexrc", "src/.codex.ts", "settings.json"]) assert.equal(labels.mergesByHand({ files: ["a.ts", path] }), isAgentSettings(path), path);
	assert.equal(labels.mergesByHand({ files: [".codex/config.toml"] }), true);
	assert.deepEqual(["GitHub", "origin"].map(labels.signInWords), ["Lokkit uses the GitHub sign-in that git has on this Mac.", "Lokkit uses the sign-in that git has on this Mac."]);
	assert.deepEqual([labels.pushCommand(false, "origin"), labels.pushCommand(true, "my_up.stream-2"), labels.pushCommand(true, undefined)], ["git push", "git push -u my_up.stream-2 HEAD", "git push"]);
	for (const name of ["a b", "$(x)", "a;b", "a/b", "ü", "", "-x", "a\nb"]) assert.equal(labels.pushCommand(true, name), "git push", name);
});

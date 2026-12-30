/// <reference types="vite/client" />
// §28: the whole window in Chromium, on a stand-in for the preload's `window.lokkit`: no agent, no Electron, no
// server. `?app` draws it (main.tsx). window.lk holds the fixture: `state` with push() to send it, emit() for a chat
// event, exit() for a process that ended by itself, menu() for a menu command, `calls` for every request the window
// made, icon() for one more icon button, `texts`, `tasks` and `diffs` for its saved plans, `reviews` for its Builds, and `answers` to steer a request's next answer (a value, or a function of its arguments).
// `?app&open=saved` (or `missing`, `long`, `none`) starts with no project: Recents with saved projects, with the last
// one's folder gone, with six long names, or Welcome and agents and then First run.
// `checking`, `signedout` and `missing` name the agents that start so ("claude,codex"), or they're ready; window.lk.agents
// is what the next check finds. A sign-in waits for signed() or its Cancel. `git` is what git:check answers: "tools",
// "repository", "top", "commit", "identity", "failed", or ready. `empty` leaves the project without conversations.
// `previews` adds the chat previews' rows to "Fix the header" (PREVIEWS) and a saved plan with code to its planner.
// `usage` is what each agent's limits are, Claude Code's then Codex's, of "ok", "near", "weekly", "low", "reached", "none", "failed" and "long"
// ("ok,ok" without it); window.lk.usage is what the next read finds.
// `pane` gives the project the Git pane's folder and branches (GitPane.md), "main" by default, or one of GIT_CASES by its
// name; window.lk.branches is what the list finds, window.lk.files what there is to commit, window.lk.log what there is to push and to pull, and a script steers the rest with lk.state.git and lk.answers.
// Orders: window.lk.orders(phase, extra) gives the header conversation a finished Build, a Build request and its closed
// planner, each with an order in that phase (OrderLine.md's table), and sends them; extra changes each order.
// Groups: window.lk.groups(views, builds) sends the header conversation's open orders for several (GroupCard.md), with a
// saved planner or a Build behind each piece that names one; builds changes a Build by its id.
import { snippetsApi } from "./store.ts";
import type { BranchView, CommitRequest, CommitResult, GitBranchesResult, GitCommitsResult, GitWay, PullResult, PushResult, GitFile, GitFilesResult, GitState, GitSwitchRequest, SwitchResult, AppSetting, AppSettingsView, ConnectorsResult, McpServerRow, McpServerView, ServerInput, AuthStatus, Cli, GitCheckResult, LoginResult, UsageLimit, UsageResult } from "../../../src/app/main/policy.ts";
import type { RecentProjects } from "../../../src/app/main/opening.ts";
import type { ChatEvent, GroupView, OpenProjectResult, OrderPhase, OrderView, PieceView, ProjectInfo, ProjectStateView, SessionInfo } from "../../../src/app/main/policy.ts";
import type { SectionDiff } from "../../../src/app/main/plans.ts";
import type { LokkitApi } from "../../../src/app/preload/preload.ts";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AgentPicker, type AgentPickerProps } from "../../../src/app/renderer/AgentPicker.tsx";
import { App } from "../../../src/app/renderer/App.tsx";
import { UsageProvider } from "../../../src/app/renderer/UsagePanel.tsx";
import { IconButton, type IconButtonProps } from "../../../src/app/renderer/Icon.tsx";
import type { OverlayView, TabsView, TabView } from "../../../src/app/preload/strip.ts";
import { Overlay } from "../../../src/app/renderer/Overlay.tsx";
import { Strip } from "../../../src/app/renderer/Strip.tsx";

declare global {
	interface Window {
		lokkit: LokkitApi;
	}
}

export const HEADER = "123e4567-e89b-42d3-a456-426614174000";
export const LOGIN = "123e4567-e89b-42d3-a456-426614174001";
export const PLANNER = "123e4567-e89b-42d3-a456-426614174002";
export const OTHER = "123e4567-e89b-42d3-a456-426614174003";
export const ORDER_BUILD = "b-0000000000a1";
export const ORDER_PLANS = { build: "p-0000000000a1", request: "p-0000000000a2" };
const at = (minute: number) => `2026-12-22T09:${String(minute).padStart(2, "0")}:00.000Z`;

// The chat previews' rows (Chat.md, "Chat previews"), one of each kind, with their ids for previews.js.
const lines = (n: number, word = "line") => Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join("\n");
const longCommand = `echo ${"checking every tide station for the clock change ".repeat(6)}`.trim();
export const PREVIEW_PLAN = "p-0000000000aa";
export const PREVIEW_CODE = `#!/usr/bin/env bash\nset -euo pipefail\n${lines(19, "echo station")}`;
export const PREVIEWS: ChatEvent[] = [
	{ type: "tool", id: "read", name: "Read", summary: "src/alerts/schedule.ts", state: "ok", detail: `export function nextAlert() {\n\t\t${"const offset = zoneOffset(zone, tide.at); ".repeat(4).trim()}\n}` },
	{ type: "tool", id: "short", name: "Bash", summary: "ls -la", state: "ok", detail: "a.ts\nb.ts" },
	{ type: "tool", id: "multi", name: "Bash", summary: "cd src && npm test", state: "ok", command: "cd src &&\nnpm test", detail: "ok" },
	{ type: "tool", id: "long", name: "Bash", summary: `${longCommand.slice(0, 199)}…`, state: "ok", command: longCommand, detail: "done" },
	{ type: "tool", id: "cut", name: "Shell", summary: "first part of a script…", state: "ok", command: "first part of a script\n… truncated", detail: "done" },
	{ type: "tool", id: "edit", name: "Edit", summary: "src/alerts/schedule.ts", state: "ok", diff: "--- src/alerts/schedule.ts\n@@ -21,4 +21,4 @@\n export function nextAlert(id: string): Date {\n   const tide = tideOn(id, day);\n-  const offset = zoneOffset(zone, createdAt);\n+  const offset = zoneOffset(zone, tide.at);\n   return new Date(tide.at - offset);\n@@ -58,1 +58,2 @@\n export async function rescheduleAll() {\n+  log(\"Moved\");" },
	{ type: "tool", id: "files", name: "Edit", summary: "src/a.ts, src/b.ts", state: "ok", diff: "--- src/a.ts\n@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;\n--- src/b.ts\n@@ -4,1 +4,1 @@\n-old\n+new" },
	{ type: "tool", id: "new", name: "Write", summary: "tools/check.sh", state: "ok", diff: "--- tools/check.sh\n@@ -0,0 +1,3 @@\n+#!/bin/sh\n+set -e\n+echo ok" },
	{ type: "tool", id: "failed", name: "Bash", summary: "npm test", state: "failed", detail: lines(30, "out") },
	{ type: "tool", id: "failededit", name: "Edit", summary: "src/c.ts", state: "failed", detail: "old_string not found in src/c.ts", diff: "-x\n+y" },
	{ type: "tool", id: "running", name: "Bash", summary: "npm run watch", state: "running" },
	{ type: "text", id: "code", text: `One line:\n\n\`\`\`sh\nnpm test -- alerts\n\`\`\`\n\nSeventeen:\n\n\`\`\`\n${lines(17)}\n\`\`\`\n\nThe script:\n\n\`\`\`bash\n${PREVIEW_CODE}\n\`\`\`` },
	{ type: "command", id: "context", name: "context", state: "done", detail: `Context usage\n${lines(20, "  tool")}` },
];

type Listener = (...args: any[]) => void;

/** A root of its own at the end of an element, or at a corner of the window. */
function place(parent: string, corner?: string) {
	const host = document.createElement("span");
	if (corner) host.style.cssText = `position: fixed; z-index: 9; ${corner}`;
	document.querySelector(parent)!.append(host);
	return createRoot(host);
}

const BOTH: Cli[] = ["claude", "codex"];

function PickerHarness({ started, value: first, ...props }: Omit<AgentPickerProps, "onChange" | "onSwitch"> & { started?: boolean }) {
	const [value, setValue] = useState(first);
	const [off, setOff] = useState(false);
	const { picks } = (window as any).lk;
	(window as any).lk.pickerOff = setOff;
	return (
		<UsageProvider connected={BOTH} turns={{}}>
			<AgentPicker {...props} value={value} disabled={props.disabled || off} onChange={(choice) => { picks.push(["change", choice]); setValue(choice); }}
				{...(started ? { onSwitch: (choice) => { picks.push(["switch", choice]); setValue(choice); } } : {})} />
		</UsageProvider>
	);
}

/** The open screen's saved projects, by `?open=`. Their keys are their place in the list, as 32 hex characters. */
export function recents(kind: string): RecentProjects {
	const key = (n: number) => String(n).padStart(32, "0");
	const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
	const talks = [{ id: HEADER, name: "Fix the header", lastActiveAt: ago(0.1) }, { id: LOGIN, name: "Fix the login", lastActiveAt: ago(30) }, { id: "gone", name: "One that is gone", lastActiveAt: ago(24 * 5) }];
	const project = (n: number, name: string, hours: number, extra = {}) => ({ key: key(n), name, path: `~/Documents/Projects/${name}`, missing: false, lastActiveAt: ago(hours), ready: 0, conversations: talks, ...extra });
	if (kind === "none") return { projects: [] };
	if (kind === "long") {
		const long = "a-project-with-a-very-long-name-".repeat(6);
		return { selected: key(0), projects: [0, 1, 2, 3, 4, 5].map((n) => project(n, `${n}-${long}`, n * 24, { ready: 12, conversations: talks.map((t) => ({ ...t, name: `${t.name} ${"and everything around it ".repeat(12)}` })) })) };
	}
	return {
		selected: key(1),
		projects: [
			project(0, "lokkit", 0.1, { ready: 1 }), project(1, "storefront", 26, { ready: 2, missing: kind === "missing" }),
			project(2, "field-notes", 24 * 9, { conversations: [] }), project(3, "pi-extensions", 24 * 400),
		],
	};
}

/** An agent's plan limits, by their name in `?usage=`. "long" has only one model's limit, its name as long as Lokkit lets it be. */
function usageOf(kind: string | undefined): UsageResult {
	const now = Date.now();
	const limit = (window: UsageLimit["window"], label: string, left: number, hours: number, scoped?: true): UsageLimit => ({ window, label, left, resetsAt: new Date(now + hours * 3_600_000).toISOString(), ...(scoped && { scoped }) });
	// 2h 14m and a half, so the words don't change while a check runs.
	const HOURS = 134.5 / 60;
	const week = limit("weekly", "Weekly", 94, 70);
	const limits: Record<string, UsageLimit[]> = {
		ok: [limit("5h", "5 hours", 72, HOURS), week, limit("weekly", "Weekly · Opus", 40, 70, true)],
		near: [limit("5h", "5 hours", 72, HOURS), week, limit("weekly", "Weekly · Opus", 18, 70, true)], weekly: [limit("5h", "5 hours", 72, HOURS), limit("weekly", "Weekly", 0, 70)],
		low: [limit("5h", "5 hours", 18, HOURS), week], reached: [limit("5h", "5 hours", 0, HOURS), week], none: [],
		long: [limit("weekly", `Weekly · ${"W".repeat(40)}`, 18, 70, true)],
	};
	return kind === "failed" ? { ok: false, error: "The fixture's read failed." } : { ok: true, limits: limits[kind ?? "ok"]!, at: new Date(now).toISOString() };
}

// `?app&window` (window.js): the worker window's fixtures, all on Fix the header's conversation. Review: a ready Build
// whose commits (git's own `diff-tree -p` text) cover several files, a new file, a deleted file, an indented wrapped
// line and a 10,000-line file; a merge refused for uncommitted files, one refused otherwise, one waiting for the
// checkout, and a merged Build. A Build whose plan change adds and removes tasks, and the planner's draft with a Build
// request.
export const W = {
	READY: "b-00000000000a", OFFERS: "b-00000000000b", REFUSED: "b-00000000000c", WAIT: "b-00000000000d", MERGED: "b-00000000000e", CHANGE: "b-00000000000f",
	DRAFT: "p-0000000000d1", REVISION: "p-0000000000d2", SESSION: "123e4567-e89b-42d3-a456-4266141740bf",
};
type Task = { id: string; title: string; metadata: Record<string, string> };
const wTask = (n: number, title: string): Task => ({ id: `task-${String(n).padStart(16, "0")}`, title, metadata: {} });
const wText = (title: string, list: Task[]) => `# ${title}\n\n## Summary\n\n${"The window shows the whole plan beside its tasks, and Review shows each finished task's changes beside the list. ".repeat(3)}\n\n## Section 1 — Context\n\n${Array.from({ length: 24 }, (_, i) => `- Point ${i + 1}: what the Build has to keep in mind, in one line.`).join("\n")}\n\n## Section 4 — Tasks\n\n${list.map((t) => `- [ ] ${t.title}\n  - **Given** the window **When** it opens **Then** it fits`).join("\n")}\n`;
const section = (path: string, kind: "M" | "A" | "D", hunk: string) => `diff --git a/${path} b/${path}\n${kind === "A" ? "new file mode 100644\nindex 0000000..07d4d82\n--- /dev/null\n" : kind === "D" ? "deleted file mode 100644\nindex a7a0e0b..0000000\n" : "index 0ead1c3..0bc91ce 100644\n"}${kind === "A" ? "" : `--- a/${path}\n`}${kind === "D" ? "+++ /dev/null\n" : `+++ b/${path}\n`}${hunk}`;
const WRAPPED = `        return "a very long line that wraps in the window because it goes on ${"and on ".repeat(30)}past the edge of the pane";`;
const BIG = 10_000;
const wCommits = () => [
	{ sha: "1".repeat(40), title: "Read a commit's diff into files", kind: "task", truncated: false, files: [{ status: "M", path: "src/a.ts" }, { status: "A", path: "src/new.ts" }, { status: "D", path: "src/old.ts" }],
		diff: section("src/a.ts", "M", `@@ -1,3 +1,3 @@\n export function header() {\n-\treturn "old";\n+${WRAPPED}\n }\n`) + section("src/new.ts", "A", "@@ -0,0 +1 @@\n+export const added = 1;\n") + section("src/old.ts", "D", "@@ -1,2 +0,0 @@\n-gone\n-line two\n") },
	{ sha: "2".repeat(40), title: "Add the 10,000-line fixture", kind: "task", truncated: false, files: [{ status: "A", path: "test/big.txt" }],
		diff: section("test/big.txt", "A", `@@ -0,0 +1,${BIG} @@\n${Array.from({ length: BIG }, (_, i) => `+line ${i + 1} of the big file\n`).join("")}`) },
	{ sha: "3".repeat(40), title: "Touch several files", kind: "task", truncated: false, files: Array.from({ length: 6 }, (_, i) => ({ status: "M", path: `src/part-${i}.ts` })),
		diff: Array.from({ length: 6 }, (_, i) => section(`src/part-${i}.ts`, "M", `@@ -1,3 +1,3 @@\n const a = ${i};\n-const b = "old ${i}";\n+const b = "new ${i}";\n const c = ${i};\n`)).join("") },
	{ sha: "4".repeat(40), title: "Tidy up", kind: "changes", truncated: false, files: [{ status: "M", path: "README.md" }],
		diff: section("README.md", "M", "@@ -1 +1 @@\n-# Old\n+# New\n") },
];
/**
 * `?app&window&updates` (updates.js): Builds brought up to date before they merge (ADR-0048), with git's own
 * `diff-tree --remerge-diff` text: one with each kind of update, one whose update waits for its agent, and one the
 * conversation asked for a correction.
 */
const MERGED = (path: string, hunk: string) => section(path, "M", hunk).replace("index ", `remerge CONFLICT (content): Merge conflict in ${path}\nindex `);
const uCommits = () => [
	wCommits()[0]!,
	{ sha: "5".repeat(40), title: "Bring up to date with main", kind: "update", truncated: false, files: [], diff: "" },
	{ sha: "6".repeat(40), title: "Kept both functions", kind: "update", conflict: true, truncated: false, files: [{ status: "M", path: "src/trips/trip.ts" }],
		diff: MERGED("src/trips/trip.ts", `@@ -12,10 +12,7 @@ export interface Trip {\n }\n \n export const nights = (trip: Trip) => trip.stops.length - 1;\n-<<<<<<< 8f1c2ab (Kept both functions)\n-export const share = (trip: Trip) => \`\${trip.id}/share\`;\n-=======\n-export const days = (trip: Trip) => trip.stops.map((stop) => stop.day);\n->>>>>>> 41d7e90 (Show a trip by day)\n+export const share = (trip: Trip) => \`\${trip.id}/share\`;\n+export const days = (trip: Trip) => trip.stops.map((stop) => stop.day);\n \n export default nights;\n`) },
	{ sha: "7".repeat(40), title: "Kept main's file", kind: "update", conflict: true, truncated: false, files: [], diff: "diff --git a/src/trips/old.ts b/src/trips/old.ts\nremerge CONFLICT (modify/delete): src/trips/old.ts deleted in 8f1c2ab (Kept main's file) and modified in 41d7e90 (Show a trip by day).  Version 41d7e90 (Show a trip by day) of src/trips/old.ts left in tree.\n" },
	{ sha: "8".repeat(40), title: "Fix the conflict", kind: "update", conflict: true, unread: true, truncated: false, files: [], diff: "" },
];
function windowFixture(state: ProjectStateView, logs: Record<string, ChatEvent[]>, texts: Record<string, string>, tasks: Record<string, Task[]>, reviews: Record<string, unknown>, updates: boolean) {
	const four = [wTask(1, "Read a commit's diff into files"), wTask(2, "Add the 10,000-line fixture"), wTask(3, "Touch several files"), wTask(4, "Tidy up")];
	const plan = (id: string, title: string, list: Task[], extra: object = {}) => {
		state.plans.push({ id, thread: `th-${id}`, title, status: "active", sha256: "x", bytes: 1, taskCount: list.length, createdAt: at(5), ...extra } as ProjectStateView["plans"][number]);
		texts[id] = wText(title, list);
		tasks[id] = list;
	};
	const build = (id: string, title: string, extra: object = {}) => {
		const planId = `p-${id.slice(2)}`;
		plan(planId, title, four);
		state.builds.push({ id, plan: planId, thread: `th-${id}`, cli: "claude", status: "active", baseBranch: "main", branch: `lokkit/${id}`, done: 4, total: 4,
			ticks: four.map((t, i) => ({ task: t.id, commit: String(i + 1).repeat(40) })), ready: true, live: false, conversation: HEADER, ...extra } as ProjectStateView["builds"][number]);
	};
	const review = (id: string, title: string, merge: object, more: object = {}) => (reviews[id] = { ok: true, review: { head: "a".repeat(40), title, baseBranch: "main", branch: `lokkit/${id}`, baseMoved: false, commits: wCommits(), uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] }, merge, ...more } });
	const ff = { kind: "ff", regenerate: false, duplicateAdrs: [] };
	if (updates) {
		build("b-0000000000a1", "Share a trip"); review("b-0000000000a1", "Share a trip", ff, { commits: uCommits() });
		build("b-0000000000a2", "Trip reminders", { ready: false, live: true, update: { files: ["src/trips/trip.ts"], with: ["Day view"] } });
		review("b-0000000000a2", "Trip reminders", { refused: "The Build is being brought up to date with main, and that isn't finished." }, { updating: { files: ["src/trips/trip.ts", `src/${"deep/".repeat(39)}a.ts`] } });
		build("b-0000000000a3", "Trip map", { ready: false, live: true, pendingChange: { note: "Day view's days() is gone from src/trips/trip.ts. Keep both functions.", at: at(57), by: "conversation" } });
		review("b-0000000000a3", "Trip map", { refused: "The Build isn't finished yet, so it can't be merged." }, { commits: uCommits().slice(0, 3) });
		return;
	}
	build(W.READY, "Ship the review split"); review(W.READY, "Ship the review split", ff);
	build(W.OFFERS, "Tidy the footer"); review(W.OFFERS, "Tidy the footer", { refused: "Merge refused. Nothing was changed. The checkout has changes that aren't committed. Commit them here or in each conversation, or with git, then merge again.", files: ["src/footer.ts"], uncommitted: true });
	build(W.REFUSED, "Rename the store"); review(W.REFUSED, "Rename the store", { refused: "The Build's worktree has changes that aren't committed. Ask the agent to finish them (Request changes), or discard the Build.", files: ["src/store.ts", "src/app.ts"] });
	build(W.WAIT, "Move the settings"); review(W.WAIT, "Move the settings", ff);
	state.checkout = { holder: { thread: LOGIN, name: "Fix the login" }, waiting: [], merges: [W.WAIT], commits: [] };
	// Active at the first draw, so its row is placed; window.js merges it then, as main does, and the row stays.
	build(W.MERGED, "Fix the login form");
	reviews[W.MERGED] = { ok: false, error: `Build ${W.MERGED} is merged, so there's nothing to review.` };
	// The plan change: the revision keeps tasks 1 and 3, drops 2 and 4, and adds two. Its session runs once window.js
	// calls lk.opened(W.SESSION).
	state.threads.push({ id: W.SESSION, cli: "claude", mode: "build", title: "Add the search box", createdAt: at(6), lastActiveAt: at(56), claudeSessionId: W.SESSION } as ProjectStateView["threads"][number]);
	logs[W.SESSION] = [{ type: "user", id: "u1", text: "Build the plan." }, { type: "text", id: "a1", text: "Task 1 is done; task 2 needs the index first." }];
	build(W.CHANGE, "Add the search box", { thread: W.SESSION, ready: false, done: 1, ticks: [{ task: four[0]!.id, commit: "1".repeat(40) }], live: true,
		planChange: { reason: "Task 2 needs the index first, so it splits in two.", at: at(55), delivered: true, revision: W.REVISION } });
	plan(W.REVISION, "Add the search box", [four[0]!, wTask(5, "Build the search index"), four[2]!, wTask(6, "Query the index")], { thread: "th-revision", status: "draft", basedOn: `p-${W.CHANGE.slice(2)}` });
	// The planner's draft, with a Build request.
	plan(W.DRAFT, "Plan the header's height", [wTask(7, "Measure the header"), wTask(8, "Fix its height"), wTask(9, "Check every viewport")],
		{ thread: PLANNER, status: "draft", conversation: HEADER, buildRequest: { cli: "claude", at: at(58) } });
}

const HEAD = "9f1c2ab".padEnd(40, "0");
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const MAIN: GitState = { branch: "main", head: HEAD, files: 3, remote: "GitHub", ahead: 2, behind: 0, check: { at: minutesAgo(2) } };
const LONG = `feature/${"tide-alerts-for-every-station-".repeat(7)}`.slice(0, 200);
/** The Git pane's variants. A name in `?pane=` that isn't here is "main". */
export const GIT_CASES: Record<string, GitState | { unread: true }> = {
	main: MAIN,
	clean: { ...MAIN, files: 0, ahead: 0 },
	pull: { ...MAIN, files: 1, behind: 3 },
	most: { ...MAIN, files: 5001, behind: 1200 },
	local: { branch: "fix/#12", head: HEAD, files: 0, remote: "GitHub", check: {} },
	alone: { branch: "main", head: HEAD, files: 2 },
	long: { ...MAIN, branch: LONG },
	detached: { branch: null, head: HEAD, files: 0, remote: "GitHub", check: { at: minutesAgo(2) } },
	merge: { ...MAIN, busy: "merge" }, rebase: { ...MAIN, busy: "rebase" }, pick: { ...MAIN, busy: "cherry-pick" }, revert: { ...MAIN, busy: "revert" },
	waits: { ...MAIN, switching: { to: "map-tiles", isNew: false, commits: false, waits: true } },
	runs: { ...MAIN, switching: { to: "map-tiles", isNew: false, commits: false, waits: false } },
	waitslong: { ...MAIN, switching: { to: LONG, isNew: false, commits: true, waits: true } },
	commits: { ...MAIN, working: { doing: "commit", count: 3, waits: true } },
	committing: { ...MAIN, working: { doing: "commit", count: 3, waits: false } },
	pushes: { ...MAIN, files: 5001, working: { doing: "push", waits: false } },
	pulls: { ...MAIN, files: 5001, working: { doing: "pull", waits: false } },
	pullwaits: { ...MAIN, working: { doing: "pull", count: 3, waits: true } },
	runslong: { ...MAIN, switching: { to: LONG, isNew: false, commits: false, waits: false } },
	empty: { branch: "main", head: null, files: 0, remote: "GitHub", check: {} },
	unread: { unread: true },
};

const file = (path: string, more: Partial<GitFile>): GitFile => ({ path, print: "a".repeat(64), ...more });
const commit = (id: string, title: string) => ({ id: id.padEnd(40, "0"), title });
/** What there is to push, and to pull. */
const LOG = {
	push: [commit("a41c3f8", "Write the 2.4 changelog"), commit("7be90d2", "Show the town next to each station")],
	pull: [commit("0b6f3c4", "Update the map library"), commit("58e07aa", "Add 14 stations in Palawan"), commit("c2d91be", "Keep the widget right at midnight")],
};
/** What there is to commit: a file for each kind of row. */
const FILES: GitFile[] = [
	file("docs/alerts.md", { diff: "@@ -3,0 +4 @@\n+Alerts are quiet at night." }),
	file("src/alerts/copy.ts", { diff: '@@ -1,3 +1,3 @@\n export const TITLE = "Tides";\n-export const HIGH = "Tide is hihg";\n+export const HIGH = "Tide is high";\n export const LOW = "Tide is low";', by: ["Tide alerts"] }),
	file("src/map/tiles.ts", { diff: "@@ -12,2 +12,2 @@\n export const TILE = 256;\n-const KEEP = 40;\n+const KEEP = 120;" }),
];

function fixture() {
	const params = new URLSearchParams(location.search);
	const state: ProjectStateView = {
		threads: params.has("empty") ? [] : [
			{ id: HEADER, cli: "claude", mode: "home", title: "Fix the header", createdAt: at(1), lastActiveAt: at(40), claudeSessionId: HEADER },
			{ id: LOGIN, cli: "codex", mode: "home", title: "Fix the login", createdAt: at(2), lastActiveAt: at(30), codexThreadId: LOGIN },
			{ id: PLANNER, cli: "claude", mode: "plan", title: "Plan the header", createdAt: at(3), lastActiveAt: at(20), claudeSessionId: PLANNER, startedBy: HEADER },
			{ id: OTHER, cli: "claude", mode: "plan", title: "Plan the login", createdAt: at(4), lastActiveAt: at(10), claudeSessionId: OTHER, startedBy: LOGIN },
		],
		...(params.has("pane") ? { git: structuredClone(GIT_CASES[params.get("pane")!] ?? MAIN) } : {}),
		plans: [], notes: [], builds: [],
		models: { claude: [{ id: "opus", label: "Opus", efforts: ["low", "high"] }], codex: [{ id: "gpt", label: "GPT", efforts: [] }] } as ProjectStateView["models"],
	};
	const logs: Record<string, ChatEvent[]> = {
		[HEADER]: [{ type: "user", id: "u1", text: "Fix the header" }, { type: "text", id: "a1", text: "The header is fixed." }],
		[LOGIN]: [{ type: "user", id: "u1", text: "Fix the login" }, { type: "text", id: "a1", text: "The login is fixed." }],
		[PLANNER]: [{ type: "user", id: "u1", text: "Plan the header" }, { type: "text", id: "a1", text: "## Plan\n\n**Saved** the plan." }],
		[OTHER]: [{ type: "user", id: "u1", text: "Plan the login" }, { type: "text", id: "a1", text: "Saved." }],
	};
	if (params.has("previews")) {
		logs[HEADER]!.push(...PREVIEWS);
		state.plans.push({ id: PREVIEW_PLAN, thread: PLANNER, title: "Check every station", status: "draft", sha256: "x", bytes: 1, taskCount: 1, createdAt: at(5) } as ProjectStateView["plans"][number]);
		logs[PLANNER]!.push({ type: "notice", id: `plan-${PREVIEW_PLAN}`, level: "info", text: `Plan saved: Check every station (${PREVIEW_PLAN})`, plan: PREVIEW_PLAN });
	}
	const listeners: Record<string, Set<Listener>> = {};
	const on = (name: string) => (callback: Listener) => {
		(listeners[name] ??= new Set()).add(callback);
		return () => void listeners[name]!.delete(callback);
	};
	const say = (name: string, ...args: unknown[]) => listeners[name]?.forEach((callback) => callback(...args));
	const calls: { name: string; args: unknown[] }[] = [];
	const answers: Record<string, unknown> = {};
	const open = new Set<string>();
	const has = (name: string, cli: Cli) => (params.get(name) ?? "").split(",").includes(cli);
	const first = (cli: Cli): AuthStatus | null => (has("checking", cli) ? null : has("missing", cli) ? { signedIn: false, missing: true } : has("signedout", cli) ? { signedIn: false } : { signedIn: true, version: cli === "claude" ? "2.1.346" : "0.151.0" });
	const agents: Record<Cli, AuthStatus | null> = { claude: first("claude"), codex: first("codex") };
	const logins: Partial<Record<Cli, (result: LoginResult) => void>> = {};
	const [claude, codex] = (params.get("usage") ?? "ok,ok").split(",");
	const usage: Record<Cli, string | undefined> = { claude, codex };
	const gitCase = (need: string | null): GitCheckResult => (need === "failed" ? { ok: false, error: "The fixture's check failed." } : need === null || need === "ready" ? { ok: true, ready: true }
		: { ok: true, ready: false, need: need as "top", ...(need === "top" ? { folder: "web", top: "tides" } : {}) });
	const kind = params.get("open");
	let project: ProjectInfo | null = kind === null ? { path: "/project", name: "project" } : null;
	const opened = (): OpenProjectResult => ({ status: "opened", project: (project = { path: "/project", name: "project" }) });
	const info = (id: string): SessionInfo => {
		const thread = state.threads.find((t) => t.id === id)!;
		return { id, cli: thread.cli, mode: thread.mode as SessionInfo["mode"], version: "1.0", expectedVersion: "1.0", ...(thread.startedBy ? { startedBy: thread.startedBy } : {}) };
	};
	const resume = (id: string, message?: string) => {
		if (open.has(id)) return { ok: false, error: "That thread is already open." };
		open.add(id);
		if (message !== undefined) logs[id]!.push({ type: "user", id: `u${logs[id]!.length}`, text: message });
		return { ok: true, session: info(id) };
	};
	// Saved plans' text and changes, by plan id.
	const texts: Record<string, string> = {};
	const diffs: Record<string, SectionDiff[]> = {};
	const plan = (id: string) => state.plans.find((p) => p.id === id);
	// Saved plans' tasks, and each Build's review, by id.
	const tasks: Record<string, Task[]> = {};
	const reviews: Record<string, unknown> = {};
	if (params.has("window")) windowFixture(state, logs, texts, tasks, reviews, params.has("updates"));
	if (params.has("previews")) texts[PREVIEW_PLAN] = `# Check every station\n\n## Summary\n\nRun this:\n\n\`\`\`bash\n${PREVIEW_CODE}\n\`\`\``;
	const lk = {
		state, logs, calls, answers, open, texts, diffs, tasks, reviews, delay: 30,
		push: () => say("state", structuredClone(state)),
		agents, usage, git: params.get("git"), gitCases: GIT_CASES,
		branches: {
			base: "main",
			recent: [{ name: "main", at: minutesAgo(5), current: true }, { name: "map-tiles", at: minutesAgo(24 * 60), ahead: 4 }, { name: "harbor-notes", at: minutesAgo(6 * 24 * 60), ahead: 1 },
				{ name: "pricing-page", at: minutesAgo(7 * 24 * 60), ahead: 2, worktree: "~/Projects/tidepool-pricing" }, { name: "station-search", at: minutesAgo(30), ahead: 3, lokkit: true }],
			remote: [{ name: "tide-chart-ios", at: minutesAgo(8 * 24 * 60), ahead: 2 }, { name: "offline-maps", at: minutesAgo(11 * 24 * 60) }],
			merged: ["old-header", "fix-login", "tide-icons", "new-footer", "first-map"].map((name, i) => ({ name, at: minutesAgo((20 + i) * 24 * 60) })),
		} as { base?: string } & Record<"recent" | "remote" | "merged", BranchView[]>,
		log: LOG as Record<GitWay, typeof LOG.push>, more: {} as Partial<Extract<GitCommitsResult, { ok: true }>>,
		files: { files: FILES } as Partial<Extract<GitFilesResult, { ok: true }>> & { files: GitFile[] },
		settings: { ["1".padStart(32, "0")]: { defaults: { home: { cli: "claude", model: "opus", effort: "high" } }, setupCommand: "npm ci", allowed: ["playwright", "tide-gauges"] } } as Record<string, { defaults?: object; setupCommand?: string; testCommand?: string; allowed?: string[] }>,
		app: { appearance: "system", keepAwake: false, quiet: [] } as AppSettingsView,
		servers: [
			{ name: "chrome-devtools", clis: ["claude", "codex"], command: "npx chrome-devtools-mcp@latest" },
			{ name: "playwright", clis: ["claude"], command: "npx @playwright/mcp@latest" },
			{ name: "postgres", clis: ["codex"], command: `/opt/homebrew/bin/${"a-long-folder/".repeat(8)}server-postgres` },
			// `alsoOn` and `trouble` as the server process would say them.
		] as (McpServerView & Partial<McpServerRow>)[],
		everywhere: [] as string[],
		/** What each agent says of a web server's sign-in, by "claude tide-gauges"; one that isn't here is open to all. */
		signIns: {} as Record<string, string>,
		/** Ends the sign-in that waits, as the user would in the browser: `state` is what it came to. */
		signInEnds: (_state: string, _reason?: string) => {},
		/** The claude.ai account's connectors, as the server process lists them; one on without being here is gone from it. */
		connectors: { ok: true, account: "account", connectors: [
			{ name: "claude.ai Gmail", needsSignIn: false, showsEmail: true }, { name: "claude.ai Google Calendar", needsSignIn: false }, { name: "claude.ai Google Drive", needsSignIn: false }, { name: "claude.ai Linear", needsSignIn: false },
			{ name: "claude.ai Figma", needsSignIn: true }, { name: "claude.ai Notion", needsSignIn: true }, { name: "claude.ai Slack", needsSignIn: true },
		] } as ConnectorsResult,
		/** The other projects each connector is on in. */
		alsoOn: { "claude.ai Google Calendar": ["field-recorder"] } as Record<string, string[]>,
		line: (cli: Cli, text: string) => say("auth", cli, text),
		/** The person finished the sign-in in the browser. */
		signed: (cli: Cli) => {
			agents[cli] = { signedIn: true };
			logins[cli]?.({ signedIn: true });
		},
		emit: (id: string, event: ChatEvent) => say("event", id, event),
		exit: (id: string, code: number | null = 1) => {
			open.delete(id);
			say("exit", id, code);
		},
		// The whole app's settings, changed by another tab.
		tell: (settings: AppSettingsView) => {
			lk.app = settings;
			say("settings", settings);
		},
		menu: (command: unknown) => say("menu", command),
		opened: (id: string) => {
			open.add(id);
			say("opened", info(id));
		},
		count: (name: string) => calls.filter((call) => call.name === name).length,
		/** Puts an icon button at the end of an element, or at a corner of the window. */
		icon: (parent: string, props: IconButtonProps, corner?: string) => place(parent, corner).render(<IconButton {...props} />),
		/** The same for an agent picker: `picks` holds what it answered. `started` makes it a started conversation's. */
		picks: [] as unknown[],
		picker: (parent: string, props: Omit<AgentPickerProps, "onChange" | "onSwitch"> & { started?: boolean }, corner?: string) => place(parent, corner).render(<PickerHarness {...props} />),
		orders: (phase: OrderPhase, extra: Partial<OrderView> = {}) => {
			const plan = (id: string, title: string, more = {}) => ({ id, thread: `th-${id}`, conversation: HEADER, title, status: "active" as const, sha256: "x", bytes: 1, taskCount: 3, createdAt: at(5), ...more });
			state.plans = [plan(ORDER_PLANS.build, "Ship search"), plan(ORDER_PLANS.request, "Add filters", { status: "draft", buildRequest: { cli: "claude", at: at(6) } })];
			state.builds = [{ id: ORDER_BUILD, plan: ORDER_PLANS.build, thread: `th-${ORDER_BUILD}`, cli: "claude", status: "active", baseBranch: "main", branch: `lokkit/${ORDER_BUILD}`, done: 3, total: 3,
				ticks: [], conversation: HEADER,
				// The line: Lokkit's own update closes its session; a conflict has its agent at work.
				...(phase === "update" ? { ready: false, live: false, update: { files: [], with: [] } } : phase === "conflict" ? { ready: false, live: true }
					// ADR-0052: a single order's `open` names its branch only while the Build is still at work.
					: phase === "open" && extra.branch !== undefined && extra.group === undefined ? { done: 1, ready: false, live: true } : { ready: true, live: false }) }];
			const order = (id: string, more: Partial<OrderView>): OrderView => ({ id, phase, build: false, merge: true, conversation: "Fix the header", conversationId: HEADER, said: "merge it when it's done", reason: "The Build needs you",
				...(phase === "away" || phase === "dirty" ? { branch: "main" } : phase === "line" || phase === "behind" ? { branch: "main", after: "Day view" } : phase === "update" ? { branch: "main" } : phase === "conflict" ? { branch: "main", files: ["src/search/index.ts"], with: ["Day view"] } : {}), ...more, ...extra });
			state.orders = [
				order("r-00000000000a", { buildId: ORDER_BUILD, plan: ORDER_PLANS.build }),
				order("r-00000000000b", { build: true, merge: false, plan: ORDER_PLANS.request, said: "build it" }),
				order("r-00000000000c", { build: true, merge: true, planner: PLANNER, said: "plan it, build it and merge it" }),
			];
			lk.push();
		},
		groups: (views: (Partial<Omit<GroupView, "pieces">> & { pieces: Partial<PieceView>[] })[], builds: Record<string, object> = {}) => {
			state.groups = views.map((view, i) => ({ id: `g-${String(i + 1).padStart(12, "0")}`, conversation: "Fix the header", conversationId: HEADER, said: "Build these three and merge each one when it's ready", build: true, merge: true, branch: "main", ...view,
				pieces: view.pieces.map((piece, n) => ({ number: n + 1, title: `Piece ${n + 1}`, state: "place" as const, ...piece })) }));
			state.builds = [];
			state.plans = [];
			state.threads = state.threads.filter((t) => !t.id.startsWith("123e4567-e89b-42d3-a456-4266141750"));
			for (const { planner, buildId, title, done = 0, total = 6, state: now, branch } of state.groups.flatMap((g) => g.pieces.map((p) => ({ ...p, branch: g.branch })))) {
				if (planner && !state.threads.some((t) => t.id === planner)) {
					state.threads.push({ id: planner, cli: "claude", mode: "plan", title, createdAt: at(3), lastActiveAt: at(20), claudeSessionId: planner, startedBy: HEADER });
					logs[planner] = [{ type: "user", id: "u1", text: `Plan ${title}` }];
				}
				if (!buildId) continue;
				const plan = `p-${buildId.slice(2)}`;
				state.plans.push({ id: plan, thread: planner ?? `th-${plan}`, conversation: HEADER, title, status: "active", sha256: "x", bytes: 1, taskCount: total, createdAt: at(5) });
				state.builds.push({ id: buildId, plan, thread: `th-${buildId}`, cli: "claude", status: now === "done" ? "merged" : now === "out" ? "discarded" : "active", baseBranch: branch, branch: `lokkit/${buildId}`, done, total, ticks: [], ready: done === total, live: now === "building", conversation: HEADER, ...builds[buildId] });
			}
			lk.push();
		},
	};
	/** A server's switch, saved: every tab is told, this one too. */
	const putOn = (key: string, name: string, scope: string) => {
		const own = (lk.settings[key] ??= {});
		lk.everywhere = [...lk.everywhere.filter((n) => n !== name), ...(scope === "all" ? [name] : [])];
		if (scope !== "all") own.allowed = [...(own.allowed ?? []).filter((n) => n !== name), ...(scope === "one" ? [name] : [])];
		say("settings", { ...lk.app });
	};
	const own: Record<string, (...args: any[]) => unknown> = {
		getProject: () => project,
		recentProjects: () => recents(kind ?? "saved"),
		// The whole app's settings: a save tells every tab, this one too.
		getSettings: () => ({ ok: true, settings: lk.app }),
		setSetting: ({ name, value }: AppSetting) => {
			const { error: _, ...kept } = lk.app;
			lk.app = { ...kept, [name]: value };
			say("settings", lk.app);
			return { ok: true, settings: lk.app };
		},
		openLink: () => ({ ok: true }),
		// Settings, by project key: what a save there would keep. A script steers one answer with lk.answers.
		projectSettings: (key: string) => ({ ok: true, name: "project", defaults: structuredClone(lk.settings[key]?.defaults ?? {}), models: structuredClone(state.models), ...(lk.settings[key]?.setupCommand ? { setupCommand: lk.settings[key]!.setupCommand } : {}), ...(lk.settings[key]?.testCommand ? { testCommand: lk.settings[key]!.testCommand } : {}) }),
		setDefaults: (key: string, defaults: object) => ({ ok: true, defaults: ((lk.settings[key] ??= {}).defaults = defaults) }),
		getConnections: (key: string) => {
			const allowed = lk.settings[key]?.allowed ?? [];
			const isConnector = (name: string) => name.startsWith("claude.ai ");
			const scope = (name: string) => (lk.everywhere.includes(name) ? "all" : allowed.includes(name) ? "one" : "off");
			const gone = allowed.filter((name) => !isConnector(name) && !lk.servers.some((s) => s.name === name)).map((name) => ({ name, clis: [], command: "", gone: true }));
			return { ok: true, servers: [...lk.servers, ...gone].map((s) => ({ alsoOn: [], ...structuredClone(s), scope: scope(s.name) })),
				connectors: [...new Set([...lk.everywhere, ...allowed, ...Object.keys(lk.alsoOn)])].filter(isConnector).map((name) => ({ name, scope: scope(name), alsoOn: scope(name) === "all" ? [] : lk.alsoOn[name] ?? [], ...(name.includes("Gmail") ? { showsEmail: true } : {}) })) };
		},
		getConnectors: () => structuredClone(lk.connectors),
		setConnection: (key: string, name: string, scope: string) => {
			putOn(key, name, scope);
			return { ok: true, scope };
		},
		// Saved without asking; a script steers a refusal with lk.answers. A value is never kept: only that there is one.
		saveServer: (key: string, { was, name, scope, ...rest }: ServerInput) => {
			const had = lk.servers.find((s) => s.name === was)?.own;
			const row = "url" in rest ? { name, clis: [], command: rest.url, own: { web: true, variables: [], hasToken: rest.token !== "" || had?.hasToken === true } }
				: { name, clis: [], command: rest.command, own: { web: false, variables: rest.variables.map((v) => ({ name: v.name, hasValue: true })), hasToken: false } };
			lk.servers = [...lk.servers.filter((s) => s.name !== was), row].sort((a, b) => (a.name < b.name ? -1 : 1));
			putOn(key, name, scope);
			return { ok: true, name };
		},
		removeServer: (key: string, name: string) => {
			lk.servers = lk.servers.filter((s) => s.name !== name);
			putOn(key, name, "off");
			return { ok: true };
		},
		serverSignInStatus: (name: string, cli: Cli) => ({ ok: true, state: lk.signIns[`${cli} ${name}`] ?? "none" }),
		serverSignIn: (name: string, cli: Cli) => new Promise((done) => {
			lk.signInEnds = (state, reason) => {
				if (state === "signedIn") {
					lk.signIns[`${cli} ${name}`] = state;
					say("settings", { ...lk.app });
				}
				done({ ok: true, state, ...(reason ? { reason } : {}) });
			};
		}),
		serverSignInOpen: () => ({ ok: true, state: "waiting" }),
		serverSignInCancel: () => {
			lk.signInEnds("needed");
			return { ok: true, state: "needed" };
		},
		serverSignOut: (name: string, cli: Cli) => {
			lk.signIns[`${cli} ${name}`] = "needed";
			say("settings", { ...lk.app });
			return { ok: true, state: "needed" };
		},
		setSetupCommand: (key: string, setupCommand: string) => ({ ok: true, setupCommand: ((lk.settings[key] ??= {}).setupCommand = setupCommand) }),
		setTestCommand: (key: string, testCommand: string) => ({ ok: true, testCommand: ((lk.settings[key] ??= {}).testCommand = testCommand) }),
		openProject: (): OpenProjectResult => ({ status: "canceled" }),
		openRecent: opened,
		openDropped: opened,
		locateProject: opened,
		getState: () => structuredClone(state),
		// None yet: the check goes on until the script says what it finds.
		authStatus: async (cli: Cli) => {
			while (!agents[cli]) await new Promise((resolve) => setTimeout(resolve, 10));
			return { ...agents[cli] };
		},
		getUsage: (cli: Cli) => usageOf(usage[cli]),
		signIn: (cli: Cli) => new Promise<LoginResult>((resolve) => { logins[cli] = resolve; }),
		cancelSignIn: (cli: Cli) => logins[cli]?.({ signedIn: false, canceled: true }),
		copyCommand: () => true,
		gitCheck: () => gitCase(lk.git),
		gitView: () => ({ ok: true }),
		// As the server: at most 50 rows a group, and how many there are; and whether the text can be a new branch.
		gitBranches: (query: string): GitBranchesResult => {
			const typed = query.trim(), dashed = typed.replace(/\s+/g, "-");
			const group = (rows: BranchView[]) => {
				const found = rows.filter((r) => r.name.toLowerCase().includes(dashed.toLowerCase()));
				return { rows: found.slice(0, 50), total: found.length };
			};
			const taken = [...lk.branches.recent, ...lk.branches.remote, ...lk.branches.merged].find((r) => r.name.toLowerCase() === dashed.toLowerCase());
			const create = typed === "" || taken?.name === typed ? {} : { create: taken ? { refused: `There is already a branch named ${taken.name}.` } : dashed.startsWith("lokkit/") ? { refused: "Lokkit keeps names that start with lokkit/ for itself." } : { name: dashed } };
			return { ok: true, ...(lk.branches.base ? { base: lk.branches.base } : {}), recent: group(lk.branches.recent), remote: group(lk.branches.remote), merged: group(lk.branches.merged), ...create };
		},
		// A check nobody pressed for finds nothing new. One that was asked for runs until the script ends it, or Cancel does.
		gitFetch: (asked: boolean) => {
			const git = state.git;
			if (!asked || !git || "unread" in git) return { ok: true };
			git.check = { ...git.check, running: true };
			lk.push();
			return { ok: true };
		},
		gitCancel: () => {
			const git = state.git;
			if (git && !("unread" in git)) git.check = { ...(git.check?.at ? { at: git.check.at } : {}), failed: true };
			lk.push();
			return { ok: true };
		},
		// It works at once. A script gives a wait with lk.state.git.switching and lk.answers, and files, work or a refusal with lk.answers.
		gitSwitch: ({ to }: GitSwitchRequest): SwitchResult => {
			const git = state.git;
			if (!git || "unread" in git) return { ok: false, error: "The fixture has no branch." };
			git.branch = to;
			delete git.switching;
			lk.push();
			return { ok: true, switched: { along: git.files } };
		},
		cancelSwitchWait: () => true,
		gitFiles: (): GitFilesResult => {
			const { branch, head } = state.git as GitState;
			return { ok: true, branch, head, total: lk.files.files.length, ...structuredClone(lk.files) };
		},
		// It works at once, and the files are gone. A script gives a wait with lk.state.git.working and lk.answers.
		gitCommit: ({ files, push }: CommitRequest): CommitResult => {
			const git = state.git as GitState;
			lk.files.files = lk.files.files.filter((file) => !files.some(({ path }) => path === file.path));
			git.files = lk.files.files.length;
			git.head = "c".repeat(40);
			git.ahead = push ? 0 : (git.ahead ?? 0) + 1;
			delete git.working;
			lk.push();
			return { ok: true, committed: files.length, ...(push ? { push: { ok: true, pushed: 1 } } : {}) };
		},
		cancelGitWait: () => true,
		// lk.more is what else the answer holds: "isNew", "hook", "cannot", "ours" or another total.
		gitCommits: (way: GitWay): GitCommitsResult => {
			const { branch, head, ahead } = state.git as GitState;
			return { ok: true, branch: branch!, head: head!, remote: "origin", commits: lk.log[way], total: lk.log[way].length, ...(way === "pull" ? { ours: ahead ?? 0 } : ahead === undefined ? { isNew: true } : {}), ...lk.more };
		},
		gitPull: (): PullResult => {
			const git = state.git as GitState, pulled = git.behind ?? 0;
			Object.assign(git, { head: "d".repeat(40), behind: 0 });
			delete git.working;
			lk.push();
			return { ok: true, pulled };
		},
		gitPush: (): PushResult => {
			const git = state.git as GitState, pushed = git.ahead ?? 0;
			Object.assign(git, { ahead: 0, behind: 0 });
			delete git.working;
			lk.push();
			return { ok: true, pushed };
		},
		openTopFolder: (): OpenProjectResult => ({ status: "elsewhere" }),
		threadLog: (id: string) => structuredClone(logs[id] ?? null),
		history: (id: string) => structuredClone(logs[id] ?? null),
		resumeThread: resume,
		close: (id: string) => open.delete(id),
		send: () => true,
		answer: () => true,
		// As the driver: the card's own events, before the answer. A script says what the tool answered.
		answerEmail: (id: string, emailId: string, send: boolean) => {
			lk.emit(id, { type: "emailed", id: emailId, state: send ? "sending" : "notSent" });
			return true;
		},
		// As the server: the card's own end, before the answer. A script gives another end, or a refusal, with lk.answers.
		approveConnections: (card: string) => {
			lk.emit(HEADER, { type: "connectionsEnded", id: card, state: "approved" });
			return { ok: true };
		},
		declineConnections: (card: string) => {
			lk.emit(HEADER, { type: "connectionsEnded", id: card, state: "notChanged" });
			return { ok: true };
		},
		approveSplit: (card: string) => {
			lk.emit(HEADER, { type: "splitEnded", id: card, state: "approved" });
			return { ok: true };
		},
		// The switch that a card holds, or the merged clash in the state: its end comes before the answer.
		answerGit: (card: string, yes: boolean) => {
			const fix = state.fixes?.find((one) => one.card === card);
			if (fix) {
				fix.state = yes ? "committed" : "thrownAway";
				lk.push();
				return { ok: true };
			}
			lk.emit(HEADER, { type: "switchEnded", id: card, state: yes ? "switched" : "notSwitched" });
			return { ok: true };
		},
		// The files on a merged clash's card. A script gives the changes with lk.answers.
		gitFix: (card: string) => {
			const fix = state.fixes?.find((one) => one.card === card);
			return fix ? { ok: true, files: fix.files.map((path) => ({ path, diff: "@@ -1,2 +1 @@\n-mine\n-theirs\n+both" })), total: fix.total } : { ok: false, error: "This merge is no longer kept." };
		},
		listSkills: () => ({ ok: true, skills: [] }),
		// The same as Lokkit's, on store.ts.
		listSnippets: snippetsApi.list, readSnippet: snippetsApi.read, createSnippet: snippetsApi.create, saveSnippet: snippetsApi.save, removeSnippet: snippetsApi.remove, revealSnippets: snippetsApi.reveal,
		listCommands: () => ({ ok: true, idle: true, commands: [] }),
		searchFiles: () => ({ ok: true, more: false, hits: [] }),
		pickAttachments: () => [],
		thumb: () => null,
		getPlan: (id: string) => (plan(id) && id in texts ? { ok: true, plan: structuredClone(plan(id)), text: texts[id], tasks: structuredClone(tasks[id] ?? []), warnings: [] } : { ok: false, error: `The fixture has no plan ${id}.` }),
		reviewBuild: (id: string) => structuredClone(reviews[id] ?? { ok: false, error: `The fixture has no review of ${id}.` }),
		// Orders: Cancel order takes the order out of the state and sends it, as main does.
		cancelOrder: (id: string) => {
			state.orders = (state.orders ?? []).filter((o) => o.id !== id);
			state.groups = (state.groups ?? []).filter((g) => g.id !== id);
			lk.push();
			return { ok: true };
		},
		// Groups: an answered or retried piece, or whole feature, goes back to the conversation's check, and a retried folder is ready.
		answerPiece: (id: string, number?: number) => pieceGoesOn(id, number),
		retryGroup: (id: string, number?: number) => pieceGoesOn(id, number),
		diffPlan: (id: string) => (id in diffs ? { ok: true, plan: structuredClone(plan(id)), base: structuredClone(plan(plan(id)!.basedOn!)), sections: diffs[id] } : { ok: false, error: `The fixture has no changes for ${id}.` }),
	};
	function pieceGoesOn(id: string, number?: number) {
		const group = state.groups!.find((g) => g.id === id)!;
		if (number === undefined && group.whole?.state === "needs") group.whole = { state: "check" };
		else if (number === undefined) delete group.folder;
		else group.pieces = group.pieces.map((p) => (p.number === number ? { number, title: p.title, state: "check", ...(p.buildId ? { buildId: p.buildId } : {}), ...(p.planner ? { planner: p.planner } : {}) } : p));
		lk.push();
		return { ok: true };
	}
	const events: Record<string, string> = { onMenuCommand: "menu", onEvent: "event", onOpened: "opened", onAuthLine: "auth", onExit: "exit", onState: "state", onSettings: "settings" };
	const lokkit = new Proxy({}, {
		get: (_, name: string) => {
			if (events[name]) return on(events[name]);
			if (name === "pathFor") return () => "";
			return async (...args: unknown[]) => {
				calls.push({ name, args });
				await new Promise((resolve) => setTimeout(resolve, name === "getState" || name === "getProject" ? 0 : lk.delay));
				if (name in answers) {
					const next = answers[name];
					delete answers[name];
					return typeof next === "function" ? next(...args) : next;
				}
				return own[name] ? own[name](...args) : { ok: false, error: `The fixture has no ${name}.` };
			};
		},
	});
	return { lk, lokkit };
}

export function AppHarness() {
	return <App />;
}

/** Puts the stand-in on the window before the first draw. */
export function install() {
	const { lk, lokkit } = fixture();
	Object.assign(window, { lk, lokkit });
}

// --- Project tabs: `?strip` and `?overlay` draw the strip page alone, or its overlay, on a stand-in for window.strip ---
// window.sk holds the fixture: show(name) draws one of STRIP_VIEWS or OVERLAY_VIEWS, set(view) any view, `calls` every
// request the page made, as [name, argument]. The strip fits to the page's width, as the strip page does.

const stripTab = (id: number, name: string, extra: Partial<TabView> = {}): TabView => ({ id, name, project: true, selected: false, mark: "folder", state: "", back: false, ...extra });
const stripView = (tabs: TabView[], extra: Partial<TabsView> = {}): TabsView => ({ tabs, closed: { needs: 0, working: 0 }, fullScreen: false, welcome: false, settings: false, ...extra });
const NAMES = ["tidepool", "field-recorder", "invoice-parser", "ledger", "atlas", "notes", "storefront", "pi-extensions", "lokkit", "harbor", "orchard", "quarry"];

export const STRIP_VIEWS: Record<string, TabsView> = {
	one: stripView([stripTab(1, "tidepool", { selected: true })]),
	empty: stripView([stripTab(1, "Open a project", { project: false, selected: true })]),
	three: stripView([stripTab(1, "tidepool", { selected: true, mark: "ring" }), stripTab(2, "field-recorder"), stripTab(3, "invoice-parser")]),
	// Each state out of view: Needs you, working, Finished, a failure (Needs you), and one coming back.
	states: stripView([
		stripTab(1, "tidepool", { selected: true }), stripTab(2, "field-recorder", { state: "needs" }), stripTab(3, "invoice-parser", { mark: "ring" }),
		stripTab(4, "ledger", { state: "finished" }), stripTab(5, "atlas", { state: "needs", mark: "ring", back: true }),
	], { closed: { needs: 1, working: 1 } }),
	twelve: stripView(NAMES.map((name, i) => stripTab(i + 1, name, { selected: i === 11, ...(i === 9 ? { state: "needs" as const } : {}) })), { closed: { needs: 0, working: 1 } }),
	long: stripView([stripTab(1, "a-project-with-a-very-long-name-".repeat(4), { selected: true }), stripTab(2, "another-very-long-project-name-".repeat(4), { state: "needs" })]),
	welcome: stripView([stripTab(1, "Open a project", { project: false, selected: true })], { welcome: true }),
	full: stripView([stripTab(1, "tidepool", { selected: true }), stripTab(2, "field-recorder")], { fullScreen: true }),
	settings: stripView([stripTab(1, "tidepool", { selected: true, state: "needs" }), stripTab(2, "field-recorder", { mark: "ring" }), stripTab(3, "invoice-parser")], { settings: true }),
	six: stripView(NAMES.slice(0, 6).map((name, i) => stripTab(i + 1, name, { selected: i === 0 }))),
	announce: stripView([stripTab(1, "tidepool", { selected: true }), stripTab(2, "field-recorder", { state: "finished", back: true })], { announce: "field-recorder has finished." }),
};

const MIN = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MIN).toISOString();
const projectsList = (open = 3): NonNullable<OverlayView["list"]> => ({
	closed: [
		{ id: 7, name: "harbor", mark: "ring", agents: ["claude", "codex"], workingMs: 12 * MIN, needs: false },
		{ id: 8, name: "orchard", mark: "folder", agents: [], needs: true },
	],
	open: NAMES.slice(0, open).map((name, i) => ({ id: i + 1, name, mark: i === 2 ? "ring" : "folder", state: (["", "needs", "working", "finished"] as const)[i % 4]!, current: i === 0 })),
	recent: [{ id: 9, name: "quarry", lastActiveAt: ago(5) }, { key: "1".repeat(32), name: "storefront", lastActiveAt: ago(26 * 60) }, { key: "2".repeat(32), name: "pi-extensions", lastActiveAt: ago(400 * 24 * 60) }, { key: "3".repeat(32), name: "older" }],
});

export const OVERLAY_VIEWS: Record<string, OverlayView> = {
	list: { short: false, list: projectsList() },
	short: { short: true, list: projectsList() },
	many: { short: false, list: projectsList(6) },
	open: { short: false, list: { closed: [], open: projectsList().open, recent: [] } },
	working: { short: false, note: { kind: "working", name: "harbor", id: 7 } },
	needs: { short: false, note: { kind: "needs", name: "orchard", id: 8 } },
};

/** The stand-in for window.strip's calls, recorded in window.sk.calls. */
function stripCalls() {
	const calls: [string, unknown][] = [];
	const record = (name: string) => (arg?: unknown) => void calls.push([name, arg]);
	return { calls, record };
}

export function StripHarness() {
	const [view, setView] = useState<TabsView>(STRIP_VIEWS[new URLSearchParams(location.search).get("view") ?? "three"]!);
	const [width, setWidth] = useState(window.innerWidth);
	const [listOpen, setListOpen] = useState(false);
	const { calls, record } = useState(stripCalls)[0];
	Object.assign((window as any), { sk: { calls, show: (name: string) => setView(STRIP_VIEWS[name]!), set: setView, setListOpen } });
	useEffect(() => {
		const resized = () => setWidth(window.innerWidth);
		window.addEventListener("resize", resized);
		return () => window.removeEventListener("resize", resized);
	}, []);
	return (
		<Strip view={view} width={width} listOpen={listOpen} onSelect={record("select")} onClose={record("close")} onAdd={record("add")} onMenu={record("menu")}
			onToggleList={() => { record("toggleList")(); setListOpen((open) => !open); }} onSettings={record("settings")} />
	);
}

export function OverlayHarness() {
	const [view, setView] = useState<OverlayView>(OVERLAY_VIEWS[new URLSearchParams(location.search).get("view") ?? "list"]!);
	const [shown, setShown] = useState(true);
	const { calls, record } = useState(stripCalls)[0];
	// Each draw is a new overlay page, as main makes one for each list or note: its focus starts again.
	const [page, setPage] = useState(0);
	Object.assign((window as any), { sk: { calls, show: (name: string) => { setView(OVERLAY_VIEWS[name]!); setShown(true); setPage((n) => n + 1); }, set: setView } });
	// Main closes the overlay on a dismiss; the fixture hides it.
	const dismiss = () => { record("dismiss")(); setShown(false); };
	return shown ? (
		<Overlay key={page} view={view} now={new Date()} onSelect={record("select")} onStop={record("stop")} onOpenRecent={record("openRecent")} onOpenAnother={() => record("openAnother")()}
			onDismiss={dismiss} onNote={record("note")} />
	) : null;
}

/** Loads the strip page's own styles, before the first draw; the overlay page draws no field of its own. */
export async function installStrip(overlay: boolean) {
	if (overlay) document.documentElement.dataset.page = "overlay";
	await import("../../../src/app/renderer/strip.css");
}

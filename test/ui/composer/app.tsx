/// <reference types="vite/client" />
// §28: the whole window in Chromium, on a stand-in for the preload's `window.lokkit`: no agent, no Electron, no
// server. `?app` draws it (main.tsx). window.lk holds the fixture: `state` with push() to send it, emit() for a chat
// event, exit() for a process that ended by itself, menu() for a menu command, `calls` for every request the window
// made, icon() for one more icon button, `texts` and `diffs` for its saved plans, and `answers` to steer a request's next answer (a value, or a function of its arguments).
// `?app&open=saved` (or `missing`, `long`, `none`) starts with no project: Recents with saved projects, with the last
// one's folder gone, with six long names, or Welcome and agents and then First run.
// `checking`, `signedout` and `missing` name the agents that start so ("claude,codex"), or they're ready; window.lk.agents
// is what the next check finds. A sign-in waits for signed() or its Cancel. `git` is what git:check answers: "tools",
// "repository", "top", "commit", "identity", "failed", or ready. `empty` leaves the project without conversations.
// `previews` adds the chat previews' rows to "Fix the header" (PREVIEWS) and a saved plan with code to its planner.
// `usage` is what each agent's limits are, Claude Code's then Codex's, of "ok", "near", "weekly", "low", "reached", "none", "failed" and "long"
// ("ok,ok" without it); window.lk.usage is what the next read finds.
// Orders: window.lk.orders(phase, extra) gives the header conversation a finished Build, a Build request and its closed
// planner, each with an order in that phase (OrderLine.md's table), and sends them; extra changes each order.
import type { AuthStatus, Cli, GitCheckResult, LoginResult, UsageLimit, UsageResult } from "../../../src/app/main/policy.ts";
import type { RecentProjects } from "../../../src/app/main/opening.ts";
import type { ChatEvent, OpenProjectResult, OrderPhase, OrderView, ProjectInfo, ProjectStateView, SessionInfo } from "../../../src/app/main/policy.ts";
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

function fixture() {
	const params = new URLSearchParams(location.search);
	const state: ProjectStateView = {
		threads: params.has("empty") ? [] : [
			{ id: HEADER, cli: "claude", mode: "home", title: "Fix the header", createdAt: at(1), lastActiveAt: at(40), claudeSessionId: HEADER },
			{ id: LOGIN, cli: "codex", mode: "home", title: "Fix the login", createdAt: at(2), lastActiveAt: at(30), codexThreadId: LOGIN },
			{ id: PLANNER, cli: "claude", mode: "plan", title: "Plan the header", createdAt: at(3), lastActiveAt: at(20), claudeSessionId: PLANNER, startedBy: HEADER },
			{ id: OTHER, cli: "claude", mode: "plan", title: "Plan the login", createdAt: at(4), lastActiveAt: at(10), claudeSessionId: OTHER, startedBy: LOGIN },
		],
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
	if (params.has("previews")) texts[PREVIEW_PLAN] = `# Check every station\n\n## Summary\n\nRun this:\n\n\`\`\`bash\n${PREVIEW_CODE}\n\`\`\``;
	const lk = {
		state, logs, calls, answers, open, texts, diffs, delay: 30,
		push: () => say("state", structuredClone(state)),
		agents, usage, git: params.get("git"),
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
				ticks: [], ready: true, live: false, conversation: HEADER }];
			const order = (id: string, more: Partial<OrderView>): OrderView => ({ id, phase, build: false, merge: true, conversation: "Fix the header", conversationId: HEADER, said: "merge it when it's done", reason: "The Build needs you", ...more, ...extra });
			state.orders = [
				order("r-00000000000a", { buildId: ORDER_BUILD, plan: ORDER_PLANS.build }),
				order("r-00000000000b", { build: true, merge: false, plan: ORDER_PLANS.request, said: "build it" }),
				order("r-00000000000c", { build: true, merge: true, planner: PLANNER, said: "plan it, build it and merge it" }),
			];
			lk.push();
		},
	};
	const own: Record<string, (...args: any[]) => unknown> = {
		getProject: () => project,
		recentProjects: () => recents(kind ?? "none"),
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
		openTopFolder: (): OpenProjectResult => ({ status: "elsewhere" }),
		threadLog: (id: string) => structuredClone(logs[id] ?? null),
		history: (id: string) => structuredClone(logs[id] ?? null),
		resumeThread: resume,
		close: (id: string) => open.delete(id),
		send: () => true,
		answer: () => true,
		listSkills: () => ({ ok: true, skills: [] }),
		listSnippets: () => ({ ok: true, folder: "/data/snippets", snippets: [], skipped: [] }),
		listCommands: () => ({ ok: true, idle: true, commands: [] }),
		searchFiles: () => ({ ok: true, more: false, hits: [] }),
		pickAttachments: () => [],
		thumb: () => null,
		getPlan: (id: string) => (plan(id) && id in texts ? { ok: true, plan: structuredClone(plan(id)), text: texts[id], tasks: [], warnings: [] } : { ok: false, error: `The fixture has no plan ${id}.` }),
		// Orders: Cancel order takes the order out of the state and sends it, as main does.
		cancelOrder: (id: string) => {
			state.orders = (state.orders ?? []).filter((o) => o.id !== id);
			lk.push();
			return { ok: true };
		},
		diffPlan: (id: string) => (id in diffs ? { ok: true, plan: structuredClone(plan(id)), base: structuredClone(plan(plan(id)!.basedOn!)), sections: diffs[id] } : { ok: false, error: `The fixture has no changes for ${id}.` }),
	};
	const events: Record<string, string> = { onMenuCommand: "menu", onEvent: "event", onOpened: "opened", onAuthLine: "auth", onExit: "exit", onState: "state" };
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
const stripView = (tabs: TabView[], extra: Partial<TabsView> = {}): TabsView => ({ tabs, closed: { needs: 0, working: 0 }, fullScreen: false, welcome: false, ...extra });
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
			onToggleList={() => { record("toggleList")(); setListOpen((open) => !open); }} />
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
		<Overlay key={page} view={view} now={new Date()} onSelect={record("select")} onStop={record("stop")} onOpenRecent={record("openRecent")} onOpenAnother={record("openAnother")}
			onDismiss={dismiss} onNote={record("note")} />
	) : null;
}

/** Loads the strip page's own styles, before the first draw; the overlay page draws no field of its own. */
export async function installStrip(overlay: boolean) {
	if (overlay) document.documentElement.dataset.page = "overlay";
	await import("../../../src/app/renderer/strip.css");
}

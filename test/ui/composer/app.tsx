// §28: the whole window in Chromium, on a stand-in for the preload's `window.lokkit`: no agent, no Electron, no
// server. `?app` draws it (main.tsx). window.lk holds the fixture: `state` with push() to send it, emit() for a chat
// event, exit() for a process that ended by itself, menu() for a menu command, `calls` for every request the window
// made, and `answers` to steer a request's next answer (a value, or a function of its arguments).
import type { ChatEvent, ProjectStateView, SessionInfo } from "../../../src/app/main/policy.ts";
import type { LokkitApi } from "../../../src/app/preload/preload.ts";
import { App } from "../../../src/app/renderer/App.tsx";

declare global {
	interface Window {
		lokkit: LokkitApi;
	}
}

export const HEADER = "123e4567-e89b-42d3-a456-426614174000";
export const LOGIN = "123e4567-e89b-42d3-a456-426614174001";
export const PLANNER = "123e4567-e89b-42d3-a456-426614174002";
export const OTHER = "123e4567-e89b-42d3-a456-426614174003";
const at = (minute: number) => `2026-12-22T09:${String(minute).padStart(2, "0")}:00.000Z`;

type Listener = (...args: any[]) => void;

function fixture() {
	const params = new URLSearchParams(location.search);
	const state: ProjectStateView = {
		threads: [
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
	const listeners: Record<string, Set<Listener>> = {};
	const on = (name: string) => (callback: Listener) => {
		(listeners[name] ??= new Set()).add(callback);
		return () => void listeners[name]!.delete(callback);
	};
	const say = (name: string, ...args: unknown[]) => listeners[name]?.forEach((callback) => callback(...args));
	const calls: { name: string; args: unknown[] }[] = [];
	const answers: Record<string, unknown> = {};
	const open = new Set<string>();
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
	const lk = {
		state, logs, calls, answers, open, delay: 30,
		push: () => say("state", structuredClone(state)),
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
	};
	const own: Record<string, (...args: any[]) => unknown> = {
		getProject: () => ({ path: "/project", name: "project" }),
		getState: () => structuredClone(state),
		authStatus: (cli: string) => (params.get("missing") === cli ? { signedIn: false, missing: true } : { signedIn: params.get("signedout") !== cli }),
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

import { useEffect, useRef, useState } from "react";
import type { Cli, MenuCommand, Mode, ProjectInfo } from "../main/policy.ts";
import { dropOutput, SessionPanel, terminalSize, type SessionView } from "./SessionPanel.tsx";
import { focusTabs, SessionTabs } from "./SessionTabs.tsx";

interface OpenProjectProps {
	busy: boolean;
	error?: string;
	onOpen(): void;
}

function OpenProject({ busy, error, onOpen }: OpenProjectProps) {
	return (
		<main className="open-project">
			<h1>Open a project</h1>
			<p className="muted">Lokkit runs Claude Code and Codex read-only in Discuss and Plan.</p>
			<div>
				<button type="button" className="button" disabled={busy} aria-busy={busy} aria-keyshortcuts="Meta+O" onClick={onOpen}>
					Open Project… <span className="hint" aria-hidden="true">⌘O</span>
				</button>
			</div>
			{error && <p className="error" role="alert">{error}</p>}
		</main>
	);
}

let nextKey = 0;

export function App() {
	const [project, setProject] = useState<ProjectInfo | null>(null);
	const [opening, setOpening] = useState(false);
	const [error, setError] = useState<string>();
	const [sessions, setSessions] = useState<SessionView[]>([]);
	const [activeKey, setActiveKey] = useState<string>();
	const [screenReader, setScreenReader] = useState(false);
	const current = useRef({ project, opening, sessions, activeKey });
	current.current = { project, opening, sessions, activeKey };
	// Tabs closed while their session was starting, and sessions being switched to Plan; checked
	// synchronously, unlike React state, so a second ⇧⌘P before a re-render does nothing.
	const closed = useRef(new Set<string>());
	const switching = useRef(new Set<string>());

	const patch = (key: string, change: Partial<SessionView>) =>
		setSessions((list) => list.map((s) => (s.key === key ? { ...s, ...change } : s)));

	async function openProject() {
		if (current.current.opening) return;
		setOpening(true);
		setError(undefined);
		try {
			const result = await window.lokkit.openProject();
			if (result.status === "opened") setProject(result.project);
			if (result.status === "error") setError(result.error);
		} finally {
			setOpening(false);
		}
	}

	async function startSession(cli: Cli, mode: Mode) {
		if (!current.current.project) {
			setError("Open a project first, then start a session.");
			return;
		}
		setError(undefined);
		const key = `session-${++nextKey}`;
		setSessions((list) => [...list, { key, id: null, cli, mode, status: "starting" }]);
		setActiveKey(key);
		const { cols, rows } = terminalSize();
		const result = await window.lokkit.startSession(cli, mode, cols, rows);
		if (closed.current.has(key)) {
			closed.current.delete(key);
			if (result.ok) {
				dropOutput(result.session.id);
				void window.lokkit.close(result.session.id);
			}
			return;
		}
		patch(key, result.ok
			? { id: result.session.id, status: "running", version: result.session.version, expectedVersion: result.session.expectedVersion }
			: { status: "error", error: result.error });
	}

	async function switchToPlan(key: string) {
		const session = current.current.sessions.find((s) => s.key === key);
		// canSwitchToPlan in policy.ts: Claude Discuss only. Main refuses the rest too.
		if (!session?.id || session.cli !== "claude" || session.mode !== "discuss" || session.status === "starting" || session.status === "switching") return;
		if (switching.current.has(key)) return;
		switching.current.add(key);
		patch(key, { status: "switching", error: undefined, notice: undefined });
		try {
			const { cols, rows } = terminalSize();
			const result = await window.lokkit.switchToPlan(session.id, cols, rows);
			patch(key, result.ok
				? { mode: "plan", status: "running", version: result.session.version, expectedVersion: result.session.expectedVersion }
				// Refused before Discuss was touched: it carries on (SessionPanel spec: refused switch).
				: result.running ? { status: "running", notice: result.error }
				: { status: "exited", exitCode: undefined, error: result.error });
		} finally {
			switching.current.delete(key);
		}
	}

	async function closeSession(key: string) {
		const { sessions: list, activeKey: active } = current.current;
		const index = list.findIndex((s) => s.key === key);
		if (index === -1) return;
		const session = list[index]!;
		if (!session.id && session.status === "starting") closed.current.add(key);
		const rest = list.filter((s) => s.key !== key);
		setSessions(rest);
		if (active === key) setActiveKey(rest[Math.min(index, rest.length - 1)]?.key);
		if (session.id) {
			dropOutput(session.id);
			await window.lokkit.close(session.id);
		}
	}

	function cycle(step: 1 | -1) {
		const { sessions: list, activeKey: active } = current.current;
		if (list.length === 0) return;
		const index = list.findIndex((s) => s.key === active);
		setActiveKey(list[(index + step + list.length) % list.length]!.key);
	}

	function onCommand(command: MenuCommand) {
		const active = current.current.activeKey;
		switch (command.type) {
			case "open-project": return void openProject();
			case "new-session": return void startSession(command.cli, command.mode);
			case "switch-to-plan": return void (active && switchToPlan(active));
			case "close-session": return void (active && closeSession(active));
			case "next-session": return cycle(1);
			case "previous-session": return cycle(-1);
			// F6 leaves the terminal for the tab strip, until the threads list replaces it (M3 task 10).
			case "focus-threads": return focusTabs();
		}
	}
	const commands = useRef(onCommand);
	commands.current = onCommand;

	useEffect(() => {
		void window.lokkit.getProject().then(setProject);
		const unsubscribe = [
			window.lokkit.onAccessibility(setScreenReader),
			window.lokkit.onMenuCommand((command) => commands.current(command)),
			window.lokkit.onExit((id, exitCode) => {
				// No tab shows it, so nothing will read its output.
				if (!current.current.sessions.some((s) => s.id === id)) dropOutput(id);
				setSessions((list) => list.map((s) =>
					s.id === id && s.status !== "switching" ? { ...s, status: "exited", exitCode, error: undefined, notice: undefined } : s));
			}),
		];
		return () => unsubscribe.forEach((off) => off());
	}, []);

	if (!project) return <OpenProject busy={opening} error={error} onOpen={() => void openProject()} />;

	return (
		<div className="app">
			<SessionTabs sessions={sessions.map(({ key, cli, mode, status }) => ({ id: key, cli, mode, status }))} activeId={activeKey}
				onSelect={setActiveKey} onClose={(key) => void closeSession(key)} onNew={() => window.lokkit.showNewSessionMenu()} />
			{error && <p className="error app-alert" role="alert">{error}</p>}
			{sessions.length === 0 && <p className="muted empty">Start a session: File → New Session (⌘T).</p>}
			{sessions.map((session) => (
				<SessionPanel key={session.key} session={session} active={session.key === activeKey} screenReader={screenReader}
					onSwitchToPlan={(key) => void switchToPlan(key)} />
			))}
		</div>
	);
}

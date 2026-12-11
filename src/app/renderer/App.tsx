import { useEffect, useRef, useState } from "react";
import type { Cli, MenuCommand, Mode, ProjectInfo, ProjectStateView } from "../main/policy.ts";
import { acceptOutput, dropOutput, PastThreadPanel, SessionPanel, terminalSize, type SessionView } from "./SessionPanel.tsx";
import { focusPlans, PlansPane } from "./PlansPane.tsx";
import { threadLabel } from "./labels.ts";
import { focusThreads, ThreadList, type ThreadRow } from "./ThreadList.tsx";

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
// Below this width at window load, the plans pane starts closed (ThreadList spec).
const WIDE = 1100;
const EMPTY_STATE: ProjectStateView = { threads: [], plans: [], notes: [], builds: [] };

/**
 * One row per thread: this window's sessions first, in the order they started, then the project's
 * past threads, newest first. A session and its saved thread share an id, so each shows once.
 */
function threadRows(sessions: SessionView[], state: ProjectStateView, started: Map<string, string>): ThreadRow[] {
	const saved = new Map(state.threads.map((t) => [t.id, t]));
	const counts = (id: string | null) => ({
		planCount: id ? state.plans.filter((p) => p.thread === id && p.status !== "cleared").length : 0,
		noteCount: id ? state.notes.filter((n) => n.thread === id).length : 0,
	});
	const resumable = (t: ProjectStateView["threads"][number]) => (t.cli === "claude" ? t.claudeSessionId : t.codexThreadId) !== undefined;
	const live = sessions.map((s): ThreadRow => {
		const thread = s.id ? saved.get(s.id) : undefined;
		return {
			id: s.key, cli: s.cli, mode: s.mode, title: thread?.title, live: s.status,
			lastActiveAt: thread?.lastActiveAt ?? started.get(s.key) ?? new Date(0).toISOString(),
			resumable: thread ? resumable(thread) : false,
			...counts(s.id),
		};
	});
	const open = new Set(sessions.map((s) => s.id));
	const past = state.threads.filter((t) => !open.has(t.id))
		.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
		.map((t): ThreadRow => ({ id: t.id, cli: t.cli, mode: t.mode, title: t.title, lastActiveAt: t.lastActiveAt, resumable: resumable(t), ...counts(t.id) }));
	return [...live, ...past];
}

export function App() {
	const [project, setProject] = useState<ProjectInfo | null>(null);
	const [opening, setOpening] = useState(false);
	const [error, setError] = useState<string>();
	const [sessions, setSessions] = useState<SessionView[]>([]);
	const [activeKey, setActiveKey] = useState<string>();
	const [screenReader, setScreenReader] = useState(false);
	const [state, setState] = useState<ProjectStateView>(EMPTY_STATE);
	const [threadsOpen, setThreadsOpen] = useState(true);
	const [plansOpen, setPlansOpen] = useState(() => window.innerWidth >= WIDE);
	const current = useRef({ project, opening, sessions, activeKey, state });
	current.current = { project, opening, sessions, activeKey, state };
	// When each session started: the time in an unnamed thread's label until it's saved.
	const started = useRef(new Map<string, string>());
	// Past threads being resumed, and why a resume failed, by thread id.
	const [resuming, setResuming] = useState<Record<string, { busy: boolean; error?: string }>>({});
	const resumingNow = useRef(new Set<string>());
	// The plans already seen, so a new one can be announced in its session's header; null until the first state.
	const seenPlans = useRef<Set<string> | null>(null);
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
		started.current.set(key, new Date().toISOString());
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
		started.current.delete(key);
		const rest = list.filter((s) => s.key !== key);
		setSessions(rest);
		if (active === key) setActiveKey(rest[Math.min(index, rest.length - 1)]?.key);
		if (session.id) {
			dropOutput(session.id);
			await window.lokkit.close(session.id);
		}
	}

	// Continues a past thread in a new terminal. Main runs the launch checks and refuses a thread
	// that's already open, in this window or another.
	async function resumeThread(id: string) {
		if (resumingNow.current.has(id) || current.current.sessions.some((s) => s.id === id)) return;
		resumingNow.current.add(id);
		setResuming((all) => ({ ...all, [id]: { busy: true } }));
		// Output may arrive before the call returns, under the id this thread had before.
		acceptOutput(id);
		const { cols, rows } = terminalSize();
		try {
			const result = await window.lokkit.resumeThread(id, cols, rows);
			if (!result.ok) {
				dropOutput(id);
				setResuming((all) => ({ ...all, [id]: { busy: false, error: result.error } }));
				return;
			}
			const { session } = result;
			const key = `session-${++nextKey}`;
			started.current.set(key, new Date().toISOString());
			setSessions((list) => [...list, {
				key, id: session.id, cli: session.cli, mode: session.mode, status: "running", version: session.version, expectedVersion: session.expectedVersion,
			}]);
			setResuming(({ [id]: _done, ...rest }) => rest);
			// The past row becomes this session's row; keep it selected.
			setActiveKey((active) => (active === id ? key : active));
		} finally {
			resumingNow.current.delete(id);
		}
	}

	// A new plan from a running session shows in its header: "Plan saved: <title>".
	function onProjectState(next: ProjectStateView) {
		const seen = seenPlans.current;
		const added = seen ? next.plans.filter((p) => !seen.has(p.id)) : [];
		seenPlans.current = new Set(next.plans.map((p) => p.id));
		setState(next);
		if (added.length === 0) return;
		const noticeAt = Date.now();
		setSessions((list) => list.map((s) => {
			const plan = added.findLast((p) => p.thread === s.id);
			return plan && s.status === "running" ? { ...s, notice: `Plan saved: ${plan.title}`, noticeAt } : s;
		}));
	}

	// A row is a session's key or a past thread's id. Lokkit saves a thread at its first message.
	async function renameThread(rowId: string, title: string) {
		const { sessions: list, state: saved } = current.current;
		const id = list.find((s) => s.key === rowId)?.id ?? rowId;
		if (!saved.threads.some((t) => t.id === id)) {
			setError("Lokkit saves a thread at its first message, so this one can't be renamed yet.");
			return;
		}
		const result = await window.lokkit.renameThread(id, title);
		setError(result.ok ? undefined : result.error);
	}

	// F6: opens the threads column if it's closed, then focuses the list.
	function showThreads() {
		setThreadsOpen(true);
		requestAnimationFrame(focusThreads);
	}

	// ⇧F6: opens the plans pane if it's closed, then focuses it.
	function showPlans() {
		setPlansOpen(true);
		requestAnimationFrame(focusPlans);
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
			case "toggle-threads": return setThreadsOpen((open) => !open);
			case "toggle-plans": return setPlansOpen((open) => !open);
			// F6 leaves the terminal for the threads list.
			case "focus-threads": return showThreads();
			case "focus-plans": return showPlans();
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

	// The project's saved threads, plans and notes: read once, then pushed by main after every change.
	useEffect(() => {
		if (!project) return;
		seenPlans.current = null;
		let live = true;
		const off = window.lokkit.onState((next) => {
			live = false; // a push is newer than any read still in flight
			onProjectState(next);
		});
		void window.lokkit.getState().then((next) => {
			if (live) onProjectState(next);
		});
		return off;
	}, [project]);

	if (!project) return <OpenProject busy={opening} error={error} onOpen={() => void openProject()} />;

	const rows = threadRows(sessions, state, started.current);
	const activeRow = rows.find((row) => row.id === activeKey);
	const past = activeRow && !activeRow.live ? activeRow : undefined;
	// The selected thread's saved id: a session's id, or a past thread's.
	const activeThreadId = past?.id ?? sessions.find((s) => s.key === activeKey)?.id ?? undefined;

	return (
		<div className="app" data-threads={threadsOpen || undefined} data-plans={plansOpen || undefined}>
			{threadsOpen && (
				<ThreadList threads={rows} activeId={activeRow?.id} error={state.error} onSelect={setActiveKey}
					onClose={(key) => void closeSession(key)} onRename={(id, title) => void renameThread(id, title)}
					onNew={() => window.lokkit.showNewSessionMenu()} />
			)}
			<div className="centre">
				{error && <p className="error app-alert" role="alert">{error}</p>}
				{!activeRow && <p className="muted empty">Start a session: File → New Session (⌘T).</p>}
				{past && (
					<PastThreadPanel key={past.id} thread={past} label={threadLabel(past)} busy={resuming[past.id]?.busy ?? false}
						error={resuming[past.id]?.error} onResume={(id) => void resumeThread(id)} />
				)}
				{sessions.map((session) => {
					const row = rows.find((r) => r.id === session.key);
					return (
						<SessionPanel key={session.key} session={session} label={row ? threadLabel(row) : ""} active={session.key === activeKey}
							screenReader={screenReader} onSwitchToPlan={(key) => void switchToPlan(key)} />
					);
				})}
			</div>
			{plansOpen && (
				<PlansPane state={state} activeThreadId={activeThreadId}
					onClear={async (id) => {
						const result = await window.lokkit.clearPlan(id);
						return result.ok ? undefined : result.error;
					}}
					onRestore={async (id) => {
						const result = await window.lokkit.restorePlan(id);
						return result.ok ? undefined : result.error;
					}} />
			)}
		</div>
	);
}

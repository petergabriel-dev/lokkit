import { useEffect, useRef, useState } from "react";
import type { BuildView, Cli, McpServerView, MenuCommand, Mode, ProjectInfo, ProjectStateView, SessionInfo, SessionResult } from "../main/policy.ts";
import { BuildReview, type ReviewData } from "./BuildReview.tsx";
import { acceptOutput, dropOutput, PastThreadPanel, SessionPanel, terminalSize, type SessionView } from "./SessionPanel.tsx";
import { focusPlans, PlansPane } from "./PlansPane.tsx";
import { McpServersDialog } from "./McpServersDialog.tsx";
import { SetupCommandDialog } from "./SetupCommandDialog.tsx";
import { threadLabel } from "./labels.ts";
import { focusThreads, ThreadList, type ThreadRow } from "./ThreadList.tsx";

/** A Build's review in this window: open in place of its terminal, with what was last loaded. */
interface ReviewState {
	open: boolean;
	loading: boolean;
	review?: ReviewData;
	error?: string;
	/** What the last Merge did. */
	notice?: string;
	busy?: "merge" | "changes";
}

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
	// A Build thread's row shows its Build's progress and state.
	const build = (id: string | null) => {
		const found = id ? state.builds.find((b) => b.thread === id) : undefined;
		return found ? { build: found } : {};
	};
	const live = sessions.map((s): ThreadRow => {
		const thread = s.id ? saved.get(s.id) : undefined;
		return {
			id: s.key, cli: s.cli, mode: s.mode, title: thread?.title, live: s.status,
			lastActiveAt: thread?.lastActiveAt ?? started.get(s.key) ?? new Date(0).toISOString(),
			resumable: thread ? resumable(thread) : false,
			...counts(s.id), ...build(s.id),
		};
	});
	const open = new Set(sessions.map((s) => s.id));
	const past = state.threads.filter((t) => !open.has(t.id))
		.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
		.map((t): ThreadRow => ({ id: t.id, cli: t.cli, mode: t.mode, title: t.title, lastActiveAt: t.lastActiveAt, resumable: resumable(t), ...counts(t.id), ...build(t.id) }));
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
	// Builds: the plan whose Build is starting, each Build's review, and the setup-command dialog.
	const [approving, setApproving] = useState<string>();
	const [approveError, setApproveError] = useState<string>();
	const [reviews, setReviews] = useState<Record<string, ReviewState>>({});
	const [setup, setSetup] = useState<{ open: boolean; error?: string }>({ open: false });
	// The MCP Servers dialog (row 43): the list from main, undefined while it loads.
	const [mcp, setMcp] = useState<{ open: boolean; servers?: McpServerView[]; allowed: string[]; error?: string }>({ open: false, allowed: [] });
	const busyBuilds = useRef(new Set<string>());
	// Plan changes: each proposal delivered once, by Build and time; the plan Read revision opens; docs setup.
	const deliveries = useRef(new Set<string>());
	const [showPlan, setShowPlan] = useState<{ plan: string; at: number }>();
	const [docs, setDocs] = useState<{ busy: boolean; error?: string; notice?: string }>({ busy: false });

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
		// A stopped Build stays selected, as its paused thread: Resume, Review and Discard are there.
		if (active === key) setActiveKey(session.mode === "build" && session.id ? session.id : rest[Math.min(index, rest.length - 1)]?.key);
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
			// The past row becomes this session's row; keep it selected.
			addSession(result.session, false);
			setResuming(({ [id]: _done, ...rest }) => rest);
		} finally {
			resumingNow.current.delete(id);
		}
	}

	/** Adds a session main has started for a thread, and selects it if that thread's row was selected. */
	function addSession(session: SessionInfo, select: boolean): string {
		const key = `session-${++nextKey}`;
		started.current.set(key, new Date().toISOString());
		setSessions((list) => [...list, {
			key, id: session.id, cli: session.cli, mode: session.mode, status: "running", version: session.version, expectedVersion: session.expectedVersion,
		}]);
		setActiveKey((active) => (select || active === session.id ? key : active));
		return key;
	}

	const patchReview = (buildId: string, change: Partial<ReviewState>) =>
		setReviews((all) => ({ ...all, [buildId]: { ...(all[buildId] ?? { open: false, loading: false }), ...change } }));

	// Approve only sends the request: the main process shows what will start and asks the user there.
	async function approveBuild(planId: string) {
		if (busyBuilds.current.has("approve")) return;
		busyBuilds.current.add("approve");
		setApproving(planId);
		setApproveError(undefined);
		const { cols, rows } = terminalSize();
		try {
			const result = await window.lokkit.approveBuild(planId, cols, rows);
			if (!result.ok) {
				if (!result.canceled) setApproveError(result.error);
				return;
			}
			if (result.session.ok) addSession(result.session.session, true);
			else setError(`The Build started, but its session didn't: ${result.session.error} Select the Build's thread and choose Resume to try again.`);
		} finally {
			busyBuilds.current.delete("approve");
			setApproving(undefined);
		}
	}

	async function loadReview(buildId: string) {
		patchReview(buildId, { open: true, loading: true, error: undefined });
		const result = await window.lokkit.reviewBuild(buildId);
		patchReview(buildId, result.ok ? { loading: false, review: result.review } : { loading: false, error: result.error });
	}

	// Merge is of the commit the review showed. The main process confirms with the user, then ends the Build's session.
	async function mergeBuild(buildId: string, head: string) {
		if (busyBuilds.current.has(buildId)) return;
		busyBuilds.current.add(buildId);
		patchReview(buildId, { busy: "merge", error: undefined, notice: undefined });
		try {
			const result = await window.lokkit.mergeBuild(buildId, head);
			if (result.ok) {
				patchReview(buildId, {
					busy: undefined,
					notice: [`Merged as ${result.commit.slice(0, 7)}${result.kind === "ff" ? " (fast-forward)" : " (merge commit)"}.`, ...result.warnings].join(" "),
				});
			} else if (result.canceled) {
				patchReview(buildId, { busy: undefined });
			} else {
				patchReview(buildId, { busy: undefined, error: [result.error, ...(result.files ?? [])].join("\n") });
				void loadReview(buildId);
			}
		} finally {
			busyBuilds.current.delete(buildId);
		}
	}

	// Sends the Build back to its agent. A session of the Build in this window carries on in its
	// terminal; a paused Build gets a new one.
	async function requestChanges(build: BuildView, note: string) {
		if (busyBuilds.current.has(build.id)) return;
		busyBuilds.current.add(build.id);
		patchReview(build.id, { busy: "changes", error: undefined, notice: undefined });
		const held = current.current.sessions.find((s) => s.id === build.thread);
		// As in Switch to Plan: the old process ending while main restarts it isn't the session's end.
		if (held) patch(held.key, { status: "switching", error: undefined, notice: undefined });
		else acceptOutput(build.thread);
		const { cols, rows } = terminalSize();
		try {
			const result = await window.lokkit.requestBuildChanges(build.id, note, cols, rows);
			if (!result.ok) {
				// Refused before anything was touched.
				if (held) patch(held.key, { status: held.status });
				else dropOutput(build.thread);
				return patchReview(build.id, { busy: undefined, error: result.error });
			}
			if (!result.session.ok) {
				// The note is saved. Unless the old session still runs, the Build is paused: Resume carries the request.
				if (held) patch(held.key, result.session.running ? { status: "running" } : { status: "exited", exitCode: undefined });
				else dropOutput(build.thread);
				return patchReview(build.id, { busy: undefined, error: `Your request is saved, but the Build's session didn't start: ${result.session.error}` });
			}
			const { session } = result.session;
			if (held) patch(held.key, { status: "running", exitCode: undefined, error: undefined, version: session.version, expectedVersion: session.expectedVersion });
			else addSession(session, false);
			patchReview(build.id, { busy: undefined, open: false });
		} finally {
			busyBuilds.current.delete(build.id);
		}
	}

	async function discardBuild(build: BuildView) {
		if (busyBuilds.current.has(build.id)) return;
		busyBuilds.current.add(build.id);
		try {
			const result = await window.lokkit.discardBuild(build.id);
			if (!result.ok && !result.canceled) setResuming((all) => ({ ...all, [build.thread]: { busy: false, error: result.error } }));
		} finally {
			busyBuilds.current.delete(build.id);
		}
	}

	/**
	 * Runs a restart of a session that may be open in this window: it shows as switching meanwhile, so
	 * its old process ending isn't its end, and keys typed then reach the new one (row 47). Returns the
	 * new session, or the refusal or failure to show.
	 */
	async function restarting(thread: string, call: () => Promise<{ ok: true; session: SessionResult } | { ok: false; error: string; canceled?: boolean }>, failed: string): Promise<string | undefined> {
		const held = current.current.sessions.find((s) => s.id === thread);
		if (held) patch(held.key, { status: "switching", error: undefined, notice: undefined });
		else acceptOutput(thread);
		const result = await call();
		const undo = (running: boolean) => {
			if (held) patch(held.key, running ? { status: held.status } : { status: "exited", exitCode: undefined });
			else dropOutput(thread);
		};
		// Refused before anything was touched.
		if (!result.ok) {
			undo(true);
			return result.canceled ? undefined : result.error;
		}
		// The new process didn't start.
		if (!result.session.ok) {
			undo(result.session.running === true);
			return `${failed} ${result.session.error}`;
		}
		const { session } = result.session;
		if (held) patch(held.key, { status: "running", mode: session.mode, exitCode: undefined, error: undefined, version: session.version, expectedVersion: session.expectedVersion });
		// Added without taking the selection: the user didn't ask for this thread.
		else addSession(session, false);
		return undefined;
	}

	/**
	 * Opens the planner that wrote the Build's plan with its proposal: once per proposal, with no
	 * click, or again on Send to planner again. Main marks it delivered first and records a failure on
	 * the change, which its line then shows.
	 */
	async function deliverPlanChange(build: BuildView, retry: boolean): Promise<string | undefined> {
		const change = build.planChange;
		const once = `${build.id}:${change?.at}`;
		if (!change || busyBuilds.current.has(build.id) || (!retry && deliveries.current.has(once))) return;
		deliveries.current.add(once);
		busyBuilds.current.add(build.id);
		const planner = current.current.state.plans.find((p) => p.id === build.plan)?.thread;
		const { cols, rows } = terminalSize();
		try {
			const call = () => window.lokkit.deliverPlanChange(build.id, cols, rows);
			if (!planner) return (await call()).ok ? undefined : "Lokkit has no saved thread for the planner that wrote this plan.";
			const refused = await restarting(planner, call, "Lokkit couldn't open the planner:");
			// The automatic delivery shows nothing of its own: a failure is on the change's line.
			return retry ? refused : undefined;
		} finally {
			busyBuilds.current.delete(build.id);
		}
	}

	// Approve revision… only sends the request: the main process shows the confirmation, switches, and resumes the Build.
	async function approveRevision(build: BuildView, planId: string): Promise<string | undefined> {
		if (busyBuilds.current.has(build.id)) return;
		busyBuilds.current.add(build.id);
		setApproving(planId);
		setApproveError(undefined);
		const { cols, rows } = terminalSize();
		try {
			const refused = await restarting(build.thread, () => window.lokkit.approveRevision(build.id, planId, cols, rows),
				"The Build switched to the revision, but its session didn't start. Select the Build's thread and choose Resume:");
			setApproveError(refused);
			return refused;
		} finally {
			busyBuilds.current.delete(build.id);
			setApproving(undefined);
		}
	}

	// Dismiss proposal: main clears the proposal and restarts the Build's session, which was waiting for this.
	async function dismissPlanChange(build: BuildView): Promise<string | undefined> {
		if (busyBuilds.current.has(build.id)) return;
		busyBuilds.current.add(build.id);
		const { cols, rows } = terminalSize();
		try {
			return await restarting(build.thread, () => window.lokkit.dismissPlanChange(build.id, cols, rows),
				"The proposal was dismissed, but the Build's session didn't start. Select the Build's thread and choose Resume:");
		} finally {
			busyBuilds.current.delete(build.id);
		}
	}

	// Read revision: the Plans pane opens on the planner's revision.
	function readRevision(planId: string) {
		setPlansOpen(true);
		setShowPlan({ plan: planId, at: Date.now() });
	}

	// Set up docs… and File → Set Up Engineering Docs…: main lists the files in its confirmation.
	async function initDocs() {
		if (!current.current.project) return setError("Open a project first, then set up its engineering docs.");
		if (busyBuilds.current.has("docs")) return;
		busyBuilds.current.add("docs");
		setPlansOpen(true);
		setDocs({ busy: true });
		try {
			const result = await window.lokkit.initDocs();
			if (!result.ok) return setDocs({ busy: false, ...(result.canceled ? {} : { error: result.error }) });
			const left = result.left.length ? ` ${result.left.join(" and ")} ${result.left.length === 1 ? "has" : "have"} your uncommitted changes: Lokkit added the pointer block and left ${result.left.length === 1 ? "it" : "them"} for you to commit.` : "";
			setDocs({ busy: false, notice: `${result.commit ? `Engineering docs set up in commit ${result.commit.slice(0, 7)}.` : result.message ?? "Engineering docs set up."}${left}` });
		} finally {
			busyBuilds.current.delete("docs");
		}
	}

	async function saveSetupCommand(command: string) {
		setSetup({ open: true });
		const result = await window.lokkit.setSetupCommand(command);
		// Cancel in the main process's confirmation leaves the dialog open, with the text as typed.
		setSetup(result.ok ? { open: false } : { open: true, ...(result.canceled ? {} : { error: result.error }) });
	}

	async function openMcpServers() {
		setMcp({ open: true, allowed: [] });
		const result = await window.lokkit.getMcpServers();
		// Closed while loading: it stays closed.
		setMcp((m) => (!m.open ? m : result.ok ? { open: true, servers: result.servers, allowed: result.allowed } : { open: true, servers: [], allowed: [], error: result.error }));
	}

	async function saveMcpAllowlist(names: string[]) {
		setMcp(({ error: _, ...m }) => m);
		const result = await window.lokkit.setMcpAllowlist(names);
		// Cancel in the main process's confirmation leaves the dialog open, with the ticks as they were.
		setMcp((m) => (result.ok ? { open: false, allowed: [] } : result.canceled ? m : { ...m, error: result.error }));
	}

	// A new plan from a running session shows in its header: "Plan saved: <title>".
	function onProjectState(next: ProjectStateView) {
		const seen = seenPlans.current;
		const added = seen ? next.plans.filter((p) => !seen.has(p.id)) : [];
		seenPlans.current = new Set(next.plans.map((p) => p.id));
		setState(next);
		// A merged or discarded Build has no session: the main process ended it. Its thread's row stays, selected if it was.
		const over = new Set(next.builds.filter((b) => b.status !== "active").map((b) => b.thread));
		const gone = current.current.sessions.filter((s) => s.id !== null && over.has(s.id));
		if (gone.length > 0) {
			for (const s of gone) {
				dropOutput(s.id!);
				started.current.delete(s.key);
			}
			setSessions((list) => list.filter((s) => s.id === null || !over.has(s.id)));
			setActiveKey((active) => gone.find((s) => s.key === active)?.id ?? active);
		}
		// A Build whose session the main process ended (before a merge it then refused) is paused, not running.
		const ended = new Set(next.builds.filter((b) => b.status === "active" && b.live === false).map((b) => b.thread));
		if (current.current.sessions.some((s) => s.id !== null && s.status === "running" && ended.has(s.id))) {
			setSessions((list) => list.map((s) =>
				s.id !== null && s.status === "running" && ended.has(s.id) ? { ...s, status: "exited", exitCode: undefined, error: undefined, notice: undefined } : s));
		}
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
			case "setup-command": return current.current.project ? setSetup({ open: true }) : setError("Open a project first, then set its Build setup command.");
			case "mcp-servers": return current.current.project ? void openMcpServers() : setError("Open a project first, then choose its MCP servers.");
			case "docs-init": return void initDocs();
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

	// A waiting proposal goes to its planner with no click, once (ADR-0018).
	useEffect(() => {
		for (const build of state.builds) {
			if (build.status === "active" && build.planChange && !build.planChange.delivered && !build.planChange.error) void deliverPlanChange(build, false);
		}
	}, [state]);

	if (!project) return <OpenProject busy={opening} error={error} onOpen={() => void openProject()} />;

	const rows = threadRows(sessions, state, started.current);
	const activeRow = rows.find((row) => row.id === activeKey);
	const past = activeRow && !activeRow.live ? activeRow : undefined;
	// The selected thread's saved id: a session's id, or a past thread's.
	const activeThreadId = past?.id ?? sessions.find((s) => s.key === activeKey)?.id ?? undefined;
	// The selected thread's Build, and its review when that's open in place of the terminal.
	const buildOf = (thread: string | null | undefined) => (thread ? state.builds.find((b) => b.thread === thread) : undefined);
	const activeBuild = buildOf(activeThreadId);
	const review = activeBuild && reviews[activeBuild.id]?.open ? reviews[activeBuild.id] : undefined;
	const closeReview = (buildId: string) => patchReview(buildId, { open: false });
	// A Build panel's plan-change buttons; each resolves with the refusal its line shows.
	const planActions = (build: BuildView) => ({
		onReadRevision: readRevision,
		onApproveRevision: (_build: string, planId: string) => approveRevision(build, planId),
		onDismissPlanChange: () => dismissPlanChange(build),
		onRedeliver: () => deliverPlanChange(build, true),
	});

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
				{activeBuild && review && (
					<BuildReview key={activeBuild.id} build={activeBuild} title={state.plans.find((p) => p.id === activeBuild.plan)?.title ?? "Build"}
						review={review.review} loading={review.loading} error={review.error} notice={review.notice} busy={review.busy}
						onBack={() => closeReview(activeBuild.id)} onRefresh={() => void loadReview(activeBuild.id)}
						onMerge={(head) => void mergeBuild(activeBuild.id, head)} onRequestChanges={(note) => void requestChanges(activeBuild, note)} />
				)}
				{past && !review && (
					<PastThreadPanel key={past.id} thread={past} label={threadLabel(past)} busy={resuming[past.id]?.busy ?? false}
						error={resuming[past.id]?.error} onResume={(id) => void resumeThread(id)}
						build={activeBuild} onReview={(id) => void loadReview(id)} onDiscard={() => activeBuild && void discardBuild(activeBuild)}
						{...(activeBuild ? planActions(activeBuild) : {})} />
				)}
				{sessions.map((session) => {
					const row = rows.find((r) => r.id === session.key);
					const build = buildOf(session.id);
					// The terminal stays mounted under an open review, so its buffer survives the toggle.
					return (
						<SessionPanel key={session.key} session={session} label={row ? threadLabel(row) : ""} active={session.key === activeKey && !review}
							screenReader={screenReader} onSwitchToPlan={(key) => void switchToPlan(key)}
							build={build} onStop={(key) => void closeSession(key)} onReview={(id) => void loadReview(id)}
							{...(build ? planActions(build) : {})} />
					);
				})}
			</div>
			<SetupCommandDialog open={setup.open} value={state.setupCommand ?? ""} error={setup.error} onSave={saveSetupCommand} onClose={() => setSetup({ open: false })} />
			<McpServersDialog open={mcp.open} servers={mcp.servers} allowed={mcp.allowed} error={mcp.error} onSave={saveMcpAllowlist} onClose={() => setMcp({ open: false, allowed: [] })} />
			{plansOpen && (
				<PlansPane state={state} activeThreadId={activeThreadId} onApprove={(planId) => void approveBuild(planId)} busy={approving} error={approveError}
					onApproveRevision={(buildId, planId) => {
						const build = state.builds.find((b) => b.id === buildId);
						if (build) void approveRevision(build, planId);
					}}
					onInitDocs={() => void initDocs()} docsBusy={docs.busy} docsError={docs.error} docsNotice={docs.notice} show={showPlan}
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

import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentStatus, BuildView, ChatEvent, Cli, McpServerView, MenuCommand, Mode, ModelOption, ProjectInfo, ProjectStateView, SessionInfo, SessionResult } from "../main/policy.ts";
import { BuildReview, type ReviewData } from "./BuildReview.tsx";
import { answerQuestion, applyChatEvent, chatFrom, EMPTY_CHAT, settleProposals, withHistory, type ChatState } from "./chat.ts";
import { proposalAction, type ProposalAction } from "../main/proposals.ts";
import { homeAlive, isRunning, PastThreadPanel, SessionPanel, StartHome, type LoginView, type SessionStatus, type SessionView } from "./SessionPanel.tsx";
import { focusPlans, PlansPane, type BuildChoice } from "./PlansPane.tsx";
import { McpServersDialog } from "./McpServersDialog.tsx";
import { SetupCommandDialog } from "./SetupCommandDialog.tsx";
import { DefaultsDialog, type DefaultsValue } from "./DefaultsDialog.tsx";
import { CLI_LABELS, threadLabel } from "./labels.ts";
import { focusThreads, ThreadList, type ThreadRow } from "./ThreadList.tsx";
import { gatherWork, NO_WORK, placeWork, returnAction, workAnnouncement, workItems, type WorkItem, type WorkPlacement } from "./work.ts";
import { WorkRow } from "./Work.tsx";

/** A Build's review in this window: open in place of its chat, with what was last loaded. */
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
			<p className="muted">Lokkit runs Claude Code and Codex with full access, and tells them not to change the project in Discuss and Plan.</p>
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
// Ids for the notice rows the page adds itself, such as "Session ended".
let nextNotice = 0;
// Below this width at window load, the plans pane starts closed (ThreadList spec).
const WIDE = 1100;
const EMPTY_STATE: ProjectStateView = { threads: [], plans: [], notes: [], builds: [] };

/** A running tab's state from its agent's: null for ended and error, which the exit event settles. */
function fromAgent(status: AgentStatus | undefined): SessionStatus | null {
	return status === "starting" || status === "idle" || status === "working" || status === "waiting" ? status : null;
}

const exitText = (exitCode: number | null) => (exitCode === null ? "Session ended." : `Session ended (exit ${exitCode})`);

/**
 * One row per thread: this window's sessions first, in the order they started, then the project's
 * past threads, newest first. A session and its saved thread share an id, so each shows once.
 */
export function threadRows(sessions: SessionView[], state: ProjectStateView, started: Map<string, string>): ThreadRow[] {
	const saved = new Map(state.threads.map((t) => [t.id, t]));
	const counts = (id: string | null) => ({
		planCount: id ? state.plans.filter((p) => p.thread === id && p.status !== "cleared").length : 0,
		noteCount: id ? state.notes.filter((n) => n.thread === id).length : 0,
	});
	// A thread with no agent session id resumes from its log (M8b).
	const resumable = (t: ProjectStateView["threads"][number]) => (t.cli === "claude" ? t.claudeSessionId : t.codexThreadId) !== undefined || t.logged === true;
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
	// M9a: the live Home is always first; every other row keeps its order. A past Home is an ordinary row.
	const pinned = (row: ThreadRow) => row.mode === "home" && row.live !== undefined && row.live !== "exited" && row.live !== "error";
	return [...live.filter(pinned), ...live.filter((row) => !pinned(row)), ...past];
}

/**
 * M9b: whether Session → Switch to Plan applies to the selected session: a running Discuss session with
 * an id, as switchToPlan below and canSwitchToPlan in policy.ts. Anything else, or nothing selected, is false.
 */
export function menuSwitchToPlan(session: Pick<SessionView, "id" | "mode" | "status"> | undefined): boolean {
	return session !== undefined && session.id !== null && session.mode === "discuss" && isRunning(session.status);
}

/**
 * What's selected after the selected tab closes. A stopped Build stays selected, as its paused thread:
 * Resume, Review and Discard are there. Closing Home selects nothing, so the centre shows Start Home with
 * the open work (M9b row 76). Any other tab hands the selection to the tab that took its place.
 */
export function selectionAfterClose(closed: Pick<SessionView, "id" | "mode">, rest: readonly { key: string }[], index: number): string | undefined {
	if (closed.mode === "build" && closed.id) return closed.id;
	if (closed.mode === "home") return undefined;
	return rest[Math.min(index, rest.length - 1)]?.key;
}

export function App() {
	const [project, setProject] = useState<ProjectInfo | null>(null);
	const [opening, setOpening] = useState(false);
	const [error, setError] = useState<string>();
	const [sessions, setSessions] = useState<SessionView[]>([]);
	const [activeKey, setActiveKey] = useState<string>();
	// Each session's chat, by its id: kept while its panel is hidden, dropped when its tab closes.
	const [chats, setChats] = useState<Record<string, ChatState>>({});
	// Why an answer or a message was refused: by session id, then question id.
	const [questionErrors, setQuestionErrors] = useState<Record<string, Record<string, string>>>({});
	// M8c: the server's refusal of a proposal card's last click, by session id, then card id.
	const [proposalErrors, setProposalErrors] = useState<Record<string, Record<string, string>>>({});
	const [sendErrors, setSendErrors] = useState<Record<string, string>>({});
	// Each CLI's login in this window (M7 task 12).
	const [logins, setLogins] = useState<Partial<Record<Cli, LoginView>>>({});
	const loggingIn = useRef(new Set<Cli>());
	// M9a: the agents signed in, as their own status commands said: what Home's PlanHandoff card offers.
	const [connected, setConnected] = useState<readonly Cli[]>([]);
	// M9a: StartHome's pending start and refusal; whether this project's window has tried its fresh Home; what the status region says.
	const [homeStart, setHomeStart] = useState<{ starting?: Cli; error?: string }>({});
	const homeStarting = useRef(false);
	const homeTried = useRef<string | null>(null);
	const [said, setSaid] = useState("");
	// M9a: File → Defaults….
	const [defaultsOpen, setDefaultsOpen] = useState(false);
	const connect = (cli: Cli, on: boolean) => setConnected((all) => (on ? (all.includes(cli) ? all : [...all, cli].sort()) : all.filter((c) => c !== cli)));
	const [state, setState] = useState<ProjectStateView>(EMPTY_STATE);
	const [threadsOpen, setThreadsOpen] = useState(true);
	const [plansOpen, setPlansOpen] = useState(() => window.innerWidth >= WIDE);
	const current = useRef({ project, opening, sessions, activeKey, state, chats });
	current.current = { project, opening, sessions, activeKey, state, chats };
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
	// Why the last approval was refused, and of which plan: Home's card shows it only under its own plan.
	const [approveError, setApproveError] = useState<{ plan: string; text: string }>();
	const [reviews, setReviews] = useState<Record<string, ReviewState>>({});
	const [setup, setSetup] = useState<{ open: boolean; error?: string }>({ open: false });
	// The MCP Servers dialog (row 43): the list from main, undefined while it loads.
	const [mcp, setMcp] = useState<{ open: boolean; servers?: McpServerView[]; allowed: string[]; error?: string }>({ open: false, allowed: [] });
	const busyBuilds = useRef(new Set<string>());
	// Plan changes: each proposal delivered once, by Build and time; the plan Read revision opens; docs setup.
	const deliveries = useRef(new Set<string>());
	const [showPlan, setShowPlan] = useState<{ plan: string; at: number }>();
	const [docs, setDocs] = useState<{ busy: boolean; error?: string; notice?: string }>({ busy: false });
	// Events for a session the page has dropped are discarded, not kept forever (review F10). Events
	// for one it hasn't added yet are kept: a session's first events come before its start resolves.
	const dropped = useRef(new Set<string>());
	// Each session's last state from its agent, so a tab added after it arrived starts in it.
	const agentStatus = useRef(new Map<string, AgentStatus>());
	// Each session's last model list (M8b), so a tab that learns its id after the list arrived still gets it.
	const reported = useRef(new Map<string, ModelOption[]>());

	const patch = (key: string, change: Partial<SessionView>) =>
		setSessions((list) => list.map((s) => (s.key === key ? { ...s, ...change } : s)));
	/** A session that has started: in its agent's state, idle until the agent says otherwise. */
	const runningStatus = (id: string): SessionStatus => fromAgent(agentStatus.current.get(id)) ?? "idle";
	const addEvent = (id: string, event: ChatEvent) => setChats((all) => ({ ...all, [id]: applyChatEvent(all[id] ?? EMPTY_CHAT, event) }));
	const notice = (id: string, level: "info" | "error", text: string) => addEvent(id, { type: "notice", id: `lokkit-${++nextNotice}`, level, text });

	/** Forget a session's chat, now and from now on: its row closed, or it ended with no row. */
	function dropChat(id: string) {
		dropped.current.add(id);
		agentStatus.current.delete(id);
		reported.current.delete(id);
		setChats(({ [id]: _gone, ...rest }) => rest);
		setQuestionErrors(({ [id]: _gone, ...rest }) => rest);
		setProposalErrors(({ [id]: _gone, ...rest }) => rest);
		setSendErrors(({ [id]: _gone, ...rest }) => rest);
	}

	/** Keep a session's events again: a resumed thread runs under the id it had when it was dropped. */
	function acceptChat(id: string) {
		dropped.current.delete(id);
	}

	/** A resumed thread's earlier messages go above what has arrived live. */
	async function loadHistory(id: string) {
		const events = await window.lokkit.history(id);
		if (!events || dropped.current.has(id)) return;
		const past = chatFrom(events.filter((e) => e.type !== "status" && e.type !== "conversation"));
		setChats((all) => ({ ...all, [id]: withHistory(past, all[id] ?? EMPTY_CHAT) }));
	}

	function onAgentEvent(id: string, event: ChatEvent) {
		if (dropped.current.has(id)) return;
		if (event.type === "conversation") return;
		// The agent's model list (M8b): the header's selects, never a row.
		if (event.type === "models") {
			const { models, model, effort } = event;
			reported.current.set(id, models);
			return setSessions((list) => list.map((s) => (s.id === id ? { ...s, models, model, effort } : s)));
		}
		if (event.type !== "status") return addEvent(id, event);
		agentStatus.current.set(id, event.status);
		// Why the agent stopped; the exit event that follows ends the tab.
		if (event.status === "error" && event.error) notice(id, "error", event.error);
		const next = fromAgent(event.status);
		if (next) setSessions((list) => list.map((s) => (s.id === id && (isRunning(s.status) || s.status === "starting") ? { ...s, status: next } : s)));
	}

	async function sendMessage(id: string, text: string) {
		const sent = await window.lokkit.send(id, text);
		setSendErrors(({ [id]: _old, ...rest }) => (sent ? rest : { ...rest, [id]: "Lokkit couldn't send that message: the session isn't running." }));
	}

	async function answer(id: string, questionId: string, answers: Record<string, string>) {
		const accepted = await window.lokkit.answer(id, questionId, answers);
		if (accepted) setChats((all) => (all[id] ? { ...all, [id]: answerQuestion(all[id], questionId, answers) } : all));
		setQuestionErrors((all) => {
			const { [questionId]: _old, ...rest } = all[id] ?? {};
			return { ...all, [id]: accepted ? rest : { ...rest, [questionId]: "Lokkit couldn't send your answer: the agent isn't waiting for it." } };
		});
	}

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

	/** A new tab; with `from` (M8c), a conversation that starts from a record of that one. Returns what main answered. */
	async function startSession(cli: Cli, mode: Mode, from?: { from?: string; model?: string; effort?: string }): Promise<SessionResult | undefined> {
		if (!current.current.project) {
			setError("Open a project first, then start a session.");
			return undefined;
		}
		setError(undefined);
		const key = `session-${++nextKey}`;
		started.current.set(key, new Date().toISOString());
		setSessions((list) => [...list, { key, id: null, cli, mode, status: "starting" }]);
		setActiveKey(key);
		return launchInto(key, cli, mode, from);
	}

	/** Starts a Discuss or Plan session in the tab `key`: a new tab, or one whose CLI wasn't signed in. */
	async function launchInto(key: string, cli: Cli, mode: Mode, from?: { from?: string; model?: string; effort?: string }): Promise<SessionResult> {
		const result = await window.lokkit.startSession(cli, mode, from);
		if (closed.current.has(key)) {
			closed.current.delete(key);
			if (result.ok) {
				dropChat(result.session.id);
				void window.lokkit.close(result.session.id);
			}
			return result;
		}
		patch(key, result.ok
			? {
				id: result.session.id, status: runningStatus(result.session.id), version: result.session.version, expectedVersion: result.session.expectedVersion,
				models: reported.current.get(result.session.id), model: result.session.model, effort: result.session.effort,
			}
			: { status: "error", error: result.error, signedOut: result.signedOut });
		if (!result.ok && result.signedOut) connect(cli, false);
		return result;
	}

	/**
	 * The model and effort from the session's next turn (M8b). The header shows what the server
	 * answered: a refusal leaves the selects on the saved choice, and its reason shows in the status.
	 */
	async function setModel(key: string, model: string, effort: string | undefined): Promise<SessionResult | undefined> {
		const session = current.current.sessions.find((s) => s.key === key);
		if (!session?.id || session.status !== "idle") return undefined;
		const id = session.id;
		const result = await window.lokkit.setModel(id, model, effort);
		if (result.ok) {
			const label = session.models?.find((m) => m.id === result.session.model)?.label ?? result.session.model ?? model;
			const said = result.session.model !== session.model ? `Model: ${label}` : `Effort: ${result.session.effort ?? "model default"}`;
			patch(key, { model: result.session.model, effort: result.session.effort, notice: said, noticeAt: Date.now() });
			settleCards(id);
		} else {
			patch(key, { notice: result.error, noticeAt: Date.now() });
		}
		return result;
	}

	/** Every proposal card of this session becomes a record (M8c). */
	const settleCards = (id: string) => setChats((all) => (all[id] ? { ...all, [id]: settleProposals(all[id]) } : all));

	/**
	 * A click on a proposal card (M8c): checked again by proposalAction, then the same handler as the
	 * header's menus, which the server checks in full. A refusal shows under the card; success settles it.
	 */
	async function onProposal(key: string, cardId: string, raw: ProposalAction): Promise<void> {
		const action = proposalAction(raw);
		const session = current.current.sessions.find((s) => s.key === key);
		if (!action || !session?.id || session.mode === "build") return;
		const id = session.id;
		let result: SessionResult | undefined;
		switch (action.kind) {
			case "switch-agent":
				result = await switchSession(key, { cli: action.cli, ...(action.model !== undefined ? { model: action.model } : {}), ...(action.effort !== undefined ? { effort: action.effort } : {}) });
				break;
			case "switch-to-plan":
				result = await switchToPlan(key);
				break;
			case "switch-to-code":
				result = await switchSession(key, { mode: "code" });
				break;
			case "set-model":
				result = await setModel(key, action.model, action.effort);
				break;
			case "new-thread":
				result = await startSession(action.cli, action.mode, { from: id, ...(action.model !== undefined ? { model: action.model } : {}), ...(action.effort !== undefined ? { effort: action.effort } : {}) });
				if (result?.ok) settleCards(id);
				break;
			case "plan-handoff":
				// M9a: the card's selects always name the agent; Home stays live and focused.
				if (session.mode !== "home" || action.cli === undefined) return;
				result = await window.lokkit.planHandoff(id, action.cli, action.model, action.effort);
				if (result.ok) settleCards(id);
				break;
		}
		setProposalErrors((all) => {
			const { [cardId]: _old, ...rest } = all[id] ?? {};
			return { ...all, [id]: result && !result.ok ? { ...rest, [cardId]: result.error } : rest };
		});
	}

	const patchLogin = (cli: Cli, change: Partial<LoginView>) =>
		setLogins((all) => ({ ...all, [cli]: { busy: false, lines: [], ...all[cli], ...change } }));

	/** Signed in: the tabs that couldn't start for it start again, in place. */
	function signedIn(cli: Cli) {
		connect(cli, true);
		setLogins(({ [cli]: _done, ...rest }) => rest);
		for (const tab of current.current.sessions.filter((s) => s.cli === cli && s.signedOut && s.id === null && s.mode !== "build")) {
			patch(tab.key, { status: "starting", error: undefined, signedOut: undefined });
			void launchInto(tab.key, cli, tab.mode);
		}
	}

	// Sign in…: main starts the CLI's own login; its lines arrive meanwhile, and the status is read again when it exits.
	async function signIn(cli: Cli) {
		if (loggingIn.current.has(cli)) return;
		loggingIn.current.add(cli);
		patchLogin(cli, { busy: true, lines: [], error: undefined });
		try {
			const result = await window.lokkit.signIn(cli);
			if ("terminal" in result) patchLogin(cli, { busy: false, terminal: result.terminal });
			else if (result.signedIn) signedIn(cli);
			else patchLogin(cli, { busy: false, error: result.error ?? `Still not signed in to ${CLI_LABELS[cli]}.` });
		} finally {
			loggingIn.current.delete(cli);
		}
	}

	// Check again, after signing in from Terminal.
	async function checkSignIn(cli: Cli) {
		if (loggingIn.current.has(cli)) return;
		loggingIn.current.add(cli);
		patchLogin(cli, { busy: true, error: undefined });
		try {
			if ((await window.lokkit.authStatus(cli)).signedIn) signedIn(cli);
			else patchLogin(cli, { busy: false, error: `Still not signed in to ${CLI_LABELS[cli]}.` });
		} finally {
			loggingIn.current.delete(cli);
		}
	}

	async function switchToPlan(key: string): Promise<SessionResult | undefined> {
		const session = current.current.sessions.find((s) => s.key === key);
		// canSwitchToPlan in policy.ts: Discuss, either agent. Main refuses the rest too.
		if (!session?.id || session.mode !== "discuss" || !isRunning(session.status)) return undefined;
		if (switching.current.has(key)) return undefined;
		switching.current.add(key);
		patch(key, { status: "switching", error: undefined, notice: undefined });
		const id = session.id;
		try {
			// A fixed message into the running session: no restart (ADR-0021).
			const result = await window.lokkit.switchToPlan(id);
			patch(key, result.ok
				? { mode: "plan", status: runningStatus(id), version: result.session.version, expectedVersion: result.session.expectedVersion }
				// Refused: Discuss carries on (SessionPanel spec: refused switch).
				: result.running ? { status: runningStatus(id), notice: result.error, noticeAt: Date.now() }
				: { status: "exited", exitCode: undefined, error: result.error });
			if (result.ok) settleCards(id);
			return result;
		} finally {
			switching.current.delete(key);
		}
	}

	/**
	 * Continues the session's conversation with the other agent, or in Code (M8b): a fresh session in
	 * the same tab and thread. The server checks it again; a refusal shows in the header and the session carries on.
	 */
	async function switchSession(key: string, target: { cli: Cli; model?: string; effort?: string } | { mode: "code" }): Promise<SessionResult | undefined> {
		const session = current.current.sessions.find((s) => s.key === key);
		if (!session?.id || session.mode === "build" || session.status !== "idle") return undefined;
		// Where it doesn't apply, the Session menu's item does nothing.
		if ("cli" in target ? target.cli === session.cli : session.mode === "code") return undefined;
		if (switching.current.has(key)) return undefined;
		switching.current.add(key);
		const id = session.id;
		const to = "cli" in target ? CLI_LABELS[target.cli] : "Code";
		// Another agent reports its own models; until it does, the selects wait.
		if ("cli" in target) reported.current.delete(id);
		patch(key, { status: "switching", switchingTo: to, error: undefined, notice: undefined, ...("cli" in target ? { models: undefined } : {}) });
		try {
			const result = await window.lokkit.switchSession(id, target);
			patch(key, result.ok
				? {
					cli: result.session.cli, mode: result.session.mode, status: runningStatus(id), switchingTo: undefined, version: result.session.version,
					expectedVersion: result.session.expectedVersion, model: result.session.model, effort: result.session.effort, models: reported.current.get(id),
				}
				: result.running ? { status: runningStatus(id), switchingTo: undefined, notice: result.error, noticeAt: Date.now() }
				: { status: "exited", switchingTo: undefined, exitCode: undefined, error: result.error });
			if (result.ok) settleCards(id);
			return result;
		} finally {
			switching.current.delete(key);
		}
	}

	/** The Switch… button: main shows the native menu of this session's valid targets. */
	function showSwitchMenu(key: string) {
		const session = current.current.sessions.find((s) => s.key === key);
		if (!session?.id || session.mode === "build" || session.status !== "idle") return;
		window.lokkit.showSwitchMenu(session.cli, session.mode);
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
		if (active === key) setActiveKey(selectionAfterClose(session, rest, index));
		if (session.id) {
			dropChat(session.id);
			await window.lokkit.close(session.id);
		}
	}

	/**
	 * M9a: starts Home with `cli` in a new tab, on the Home default's model when that default names this
	 * agent. Signed out, the tab shows the sign-in panel and Home starts in place once signed in; any
	 * other refusal closes the tab and shows under StartHome's buttons.
	 */
	async function startHome(cli: Cli, remember = false) {
		if (!current.current.project || homeStarting.current || current.current.sessions.some(homeAlive)) return;
		homeStarting.current = true;
		setHomeStart({ starting: cli });
		setError(undefined);
		const saved = current.current.state.defaults?.home;
		const choice = saved?.cli === cli && saved.model !== undefined ? { model: saved.model, ...(saved.effort !== undefined ? { effort: saved.effort } : {}) } : undefined;
		// StartHome's click makes this agent the Home default (its saved model kept when the agent is the same).
		if (remember && saved?.cli !== cli) void window.lokkit.setDefaults({ ...current.current.state.defaults, home: { cli } }).catch(() => {});
		const key = `session-${++nextKey}`;
		started.current.set(key, new Date().toISOString());
		setSessions((list) => [...list, { key, id: null, cli, mode: "home", status: "starting" }]);
		setActiveKey(key);
		try {
			const result = await launchInto(key, cli, "home", choice);
			if (result.ok) {
				setHomeStart({});
				setSaid(`Home started with ${CLI_LABELS[cli]}.`);
			} else if (result.signedOut) {
				setHomeStart({});
			} else {
				started.current.delete(key);
				setSessions((list) => list.filter((s) => s.key !== key));
				setActiveKey((active) => (active === key ? undefined : active));
				setHomeStart({ error: result.error });
			}
		} finally {
			homeStarting.current = false;
		}
	}

	/** M9a: the Defaults dialog's Save. Resolves to the server's refusal; success closes it, and the state push shows the new defaults. */
	async function saveDefaults(next: DefaultsValue): Promise<string | undefined> {
		const result = await window.lokkit.setDefaults(next);
		if (!result.ok) return result.error;
		setDefaultsOpen(false);
		return undefined;
	}

	// Continues a past thread in a new tab, its earlier messages above. Main runs the launch checks and refuses a thread
	// that's already open, in this window or another.
	async function resumeThread(id: string) {
		if (resumingNow.current.has(id) || current.current.sessions.some((s) => s.id === id)) return;
		// M9a: a past Home replaces a live Home that has no message yet (it has no thread); one with messages is the server's to refuse.
		if (current.current.state.threads.find((t) => t.id === id)?.mode === "home") {
			const fresh = current.current.sessions.find((s) => homeAlive(s) && !current.current.state.threads.some((t) => t.id === s.id));
			if (fresh) await closeSession(fresh.key);
		}
		resumingNow.current.add(id);
		setResuming((all) => ({ ...all, [id]: { busy: true } }));
		// Events may arrive before the call returns, under the id this thread had before.
		acceptChat(id);
		try {
			const result = await window.lokkit.resumeThread(id);
			if (!result.ok) {
				dropChat(id);
				setResuming((all) => ({ ...all, [id]: { busy: false, error: result.error } }));
				return;
			}
			// The past row becomes this session's row; keep it selected.
			addSession(result.session, false, true);
			setResuming(({ [id]: _done, ...rest }) => rest);
		} finally {
			resumingNow.current.delete(id);
		}
	}

	/**
	 * Adds a session main has started for a thread, and selects it if that thread's row was selected.
	 * A resumed one (`history`) shows its earlier messages too.
	 */
	function addSession(session: SessionInfo, select: boolean, history: boolean): string {
		const key = `session-${++nextKey}`;
		started.current.set(key, new Date().toISOString());
		acceptChat(session.id);
		setSessions((list) => [...list, {
			key, id: session.id, cli: session.cli, mode: session.mode, status: runningStatus(session.id), version: session.version, expectedVersion: session.expectedVersion,
			models: reported.current.get(session.id), model: session.model, effort: session.effort,
		}]);
		setActiveKey((active) => (select || active === session.id ? key : active));
		if (history) void loadHistory(session.id);
		return key;
	}

	const patchReview = (buildId: string, change: Partial<ReviewState>) =>
		setReviews((all) => ({ ...all, [buildId]: { ...(all[buildId] ?? { open: false, loading: false }), ...change } }));

	// Approve only sends the request: the main process shows what will start and asks the user there.
	// From Home's card (M9b) the new Build isn't selected: Home stays, and the Build's row appears there.
	async function approveBuild(planId: string, choice: BuildChoice, select = true) {
		if (busyBuilds.current.has("approve")) return;
		busyBuilds.current.add("approve");
		setApproving(planId);
		setApproveError(undefined);
		try {
			const result = await window.lokkit.approveBuild(planId, choice);
			if (!result.ok) {
				if (!result.canceled) setApproveError({ plan: planId, text: result.error });
				return;
			}
			if (result.session.ok) addSession(result.session.session, select, false);
			else setError(`The Build started, but its session didn't: ${result.session.error} Select the Build's thread and choose Resume to try again.`);
		} finally {
			busyBuilds.current.delete("approve");
			setApproving(undefined);
		}
	}

	/** Loads the review. `refused` is a refused merge's message, which stays shown over the reload. */
	async function loadReview(buildId: string, refused?: string) {
		patchReview(buildId, { open: true, loading: true, error: refused });
		const result = await window.lokkit.reviewBuild(buildId);
		patchReview(buildId, result.ok ? { loading: false, review: result.review, error: refused } : { loading: false, error: result.error });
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
				// The reload shows what changed since, and keeps the refusal on screen.
				patchReview(buildId, { busy: undefined });
				void loadReview(buildId, [result.error, ...(result.files ?? [])].join("\n"));
			}
		} finally {
			busyBuilds.current.delete(buildId);
		}
	}

	// Sends the Build back to its agent. A running session of the Build gets the fixed changes message
	// and carries on; a paused Build gets a new one.
	async function requestChanges(build: BuildView, note: string) {
		if (busyBuilds.current.has(build.id)) return;
		busyBuilds.current.add(build.id);
		patchReview(build.id, { busy: "changes", error: undefined, notice: undefined });
		const held = current.current.sessions.find((s) => s.id === build.thread && isRunning(s.status));
		if (!held) acceptChat(build.thread);
		try {
			const result = await window.lokkit.requestBuildChanges(build.id, note);
			if (!result.ok) {
				// Refused before anything was touched.
				if (!held) dropChat(build.thread);
				return patchReview(build.id, { busy: undefined, error: result.error });
			}
			if (!result.session.ok) {
				// The note is saved. The Build is paused, or its session didn't take the message: Resume carries the request.
				if (!held) dropChat(build.thread);
				return patchReview(build.id, { busy: undefined, error: `Your request is saved, but the Build's session didn't get it: ${result.session.error}` });
			}
			if (!held) addSession(result.session.session, false, true);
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
	 * Runs a restart of a session that may be open in this window, or a fixed message into it: it shows
	 * as switching meanwhile, so its old process ending isn't its end. Returns the refusal or failure to
	 * show, or undefined.
	 */
	async function restarting(thread: string, call: () => Promise<{ ok: true; session: SessionResult } | { ok: false; error: string; canceled?: boolean }>, failed: string): Promise<string | undefined> {
		const held = current.current.sessions.find((s) => s.id === thread);
		if (held) patch(held.key, { status: "switching", error: undefined, notice: undefined });
		acceptChat(thread);
		const result = await call();
		const undo = (running: boolean) => {
			if (held) patch(held.key, running ? { status: isRunning(held.status) ? runningStatus(thread) : held.status } : { status: "exited", exitCode: undefined });
			else dropChat(thread);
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
		if (held) patch(held.key, { status: runningStatus(session.id), mode: session.mode, exitCode: undefined, error: undefined, version: session.version, expectedVersion: session.expectedVersion });
		// Added without taking the selection: the user didn't ask for this thread.
		else addSession(session, false, true);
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
		try {
			const call = () => window.lokkit.deliverPlanChange(build.id);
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
		try {
			const refused = await restarting(build.thread, () => window.lokkit.approveRevision(build.id, planId),
				"The Build switched to the revision, but its session didn't start. Select the Build's thread and choose Resume:");
			setApproveError(refused === undefined ? undefined : { plan: planId, text: refused });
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
		try {
			return await restarting(build.thread, () => window.lokkit.dismissPlanChange(build.id),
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
		// M9a: a fresh Home each time the project opens, with the Home default, when its agent is signed in. Never awaited by a render.
		const opened = current.current.project?.path ?? null;
		if (opened && homeTried.current !== opened) {
			homeTried.current = opened;
			const home = next.defaults?.home;
			if (home) void window.lokkit.authStatus(home.cli).then((status) => status.signedIn && void startHome(home.cli), () => {});
		}
		const seen = seenPlans.current;
		const added = seen ? next.plans.filter((p) => !seen.has(p.id)) : [];
		seenPlans.current = new Set(next.plans.map((p) => p.id));
		setState(next);
		// A merged or discarded Build has no session: the main process ended it. Its thread's row stays, selected if it was.
		const over = new Set(next.builds.filter((b) => b.status !== "active").map((b) => b.thread));
		const gone = current.current.sessions.filter((s) => s.id !== null && over.has(s.id));
		if (gone.length > 0) {
			for (const s of gone) {
				dropChat(s.id!);
				started.current.delete(s.key);
			}
			setSessions((list) => list.filter((s) => s.id === null || !over.has(s.id)));
			setActiveKey((active) => gone.find((s) => s.key === active)?.id ?? active);
		}
		// A Build whose session the main process ended (before a merge it then refused) is paused, not running.
		const ended = new Set(next.builds.filter((b) => b.status === "active" && b.live === false).map((b) => b.thread));
		if (current.current.sessions.some((s) => s.id !== null && isRunning(s.status) && ended.has(s.id))) {
			setSessions((list) => list.map((s) =>
				s.id !== null && isRunning(s.status) && ended.has(s.id) ? { ...s, status: "exited", exitCode: undefined, error: undefined, notice: undefined } : s));
		}
		if (added.length === 0) return;
		const noticeAt = Date.now();
		setSessions((list) => list.map((s) => {
			const plan = added.findLast((p) => p.thread === s.id);
			return plan && isRunning(s.status) ? { ...s, notice: `Plan saved: ${plan.title}`, noticeAt } : s;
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
			case "switch": return void (active && switchSession(active, command.cli ? { cli: command.cli } : { mode: "code" }));
			case "stop": {
				const session = current.current.sessions.find((s) => s.key === active);
				return void (session?.id && isRunning(session.status) && window.lokkit.stop(session.id));
			}
			case "close-session": return void (active && closeSession(active));
			case "next-session": return cycle(1);
			case "previous-session": return cycle(-1);
			case "toggle-threads": return setThreadsOpen((open) => !open);
			case "toggle-plans": return setPlansOpen((open) => !open);
			// F6 leaves the chat for the threads list.
			case "focus-threads": return showThreads();
			case "focus-plans": return showPlans();
			case "setup-command": return current.current.project ? setSetup({ open: true }) : setError("Open a project first, then set its Build setup command.");
			case "mcp-servers": return current.current.project ? void openMcpServers() : setError("Open a project first, then choose its MCP servers.");
			case "defaults": return current.current.project ? setDefaultsOpen(true) : setError("Open a project first, then set its defaults.");
			case "returned": return onReturned(command.awayMs);
			case "docs-init": return void initDocs();
		}
	}
	/**
	 * M9c (ADR-0030): the user came back to this project after it changed. Away for the project's away time:
	 * Home's open rows gather under "What now?" after its last row, and a running, idle Home is asked what's
	 * next. The gather is UI only; a skipped or refused request shows nothing.
	 */
	function onReturned(awayMs: number) {
		const { sessions: all, state: now, chats: logs } = current.current;
		const home = all.find(homeAlive) ?? all.find((s) => s.mode === "home");
		const action = returnAction(awayMs, now.defaults?.awayMinutes, home);
		if (!action.gather) return;
		const chat = home?.id ? logs[home.id] : undefined;
		const count = Math.max(1, (chat?.hidden ?? 0) + (chat?.rows.length ?? 0));
		setWork((prev) => {
			const placement = gatherWork(prev.placement, count);
			return placement === prev.placement ? prev : { placement, announce: prev.announce, gathered: (prev.gathered ?? 0) + 1 };
		});
		if (action.ask) void window.lokkit.whatNow(action.ask).catch(() => undefined);
	}
	const commands = useRef(onCommand);
	commands.current = onCommand;
	const events = useRef(onAgentEvent);
	events.current = onAgentEvent;
	const opened = useRef<(session: SessionInfo) => void>(() => {});
	opened.current = (session: SessionInfo) => {
		if (!current.current.sessions.some((s) => s.id === session.id)) addSession(session, false, true);
	};

	useEffect(() => {
		void window.lokkit.getProject().then(setProject);
		// M9a: which agents are signed in, read once; Sign in… and a signed-out start update it.
		for (const cli of ["claude", "codex"] as const) void window.lokkit.authStatus(cli).then((status) => connect(cli, status.signedIn), () => {});
		const unsubscribe = [
			window.lokkit.onMenuCommand((command) => commands.current(command)),
			window.lokkit.onEvent((id, event) => events.current(id, event)),
			// M9a: a planner Home handed off to joins the list without taking focus; Home stays selected.
			window.lokkit.onOpened((session) => opened.current(session)),
			window.lokkit.onAuthLine((cli, text) => setLogins((all) => {
				const login = all[cli];
				return login?.busy ? { ...all, [cli]: { ...login, lines: [...login.lines, text] } } : all;
			})),
			window.lokkit.onExit((id, exitCode) => {
				const tab = current.current.sessions.find((s) => s.id === id);
				// No tab shows it, so nothing will read its rows.
				if (!tab) return dropChat(id);
				agentStatus.current.delete(id);
				// A restart's old process ending isn't the session's end.
				if (tab.status === "switching") return;
				notice(id, "info", exitText(exitCode));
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

	// M9b: Session → Switch to Plan follows the selected session; main applies it to the focused window's menu.
	const canSwitch = menuSwitchToPlan(sessions.find((s) => s.key === activeKey));
	useEffect(() => window.lokkit.setMenuContext(canSwitch), [canSwitch]);

	// M9b: Home's work rows (ADR-0029): the items from the window's own state, and where they sit in the Home
	// tab's transcript. UI only: nothing here is logged or sent to Home's agent. The same items and placement
	// come back while nothing changed, so a Home delta re-renders no row.
	const items = useRef<readonly WorkItem[]>([]);
	const [work, setWork] = useState<{ placement: WorkPlacement; announce?: string; gathered?: number }>({ placement: NO_WORK });
	const home = sessions.find(homeAlive) ?? sessions.find((s) => s.mode === "home");
	useEffect(() => {
		const next = workItems(sessions, chats, state, items.current);
		items.current = next;
		const chat = home?.id ? chats[home.id] : undefined;
		// After Home's first row at the earliest: a new Home lists its open work under its first message.
		const count = Math.max(1, (chat?.hidden ?? 0) + (chat?.rows.length ?? 0));
		setWork((prev) => {
			const placement = placeWork(prev.placement, home?.key, next, count);
			if (placement === prev.placement) return prev;
			// M9c: a new Home's first open rows come gathered under "What now?", announced once.
			const fresh = placement.heading !== undefined && placement.host !== prev.placement.host;
			return { placement, announce: workAnnouncement(prev.placement, placement) ?? prev.announce, gathered: fresh ? (prev.gathered ?? 0) + 1 : prev.gathered };
		});
	}, [sessions, chats, state, home?.key, home?.id]);

	// A waiting proposal goes to its planner with no click, once (ADR-0018).
	useEffect(() => {
		for (const build of state.builds) {
			if (build.status === "active" && build.planChange && !build.planChange.delivered && !build.planChange.error) void deliverPlanChange(build, false);
		}
	}, [state]);

	// M9b: a work row's buttons only open things. Open thread selects the thread's row, live or past.
	const openThread = (thread: string) => setActiveKey(current.current.sessions.find((s) => s.id === thread)?.key ?? thread);
	const openReview = (buildId: string) => {
		const build = current.current.state.builds.find((b) => b.id === buildId);
		if (!build) return;
		openThread(build.thread);
		// A fresh open, as the Build panel's Review: no refusal to keep.
		void loadReview(build.id);
	};
	// Drawn once per change of what a row shows; its handlers read the latest state through refs and setters.
	const renderWork = useCallback((item: WorkItem) => (
		<WorkRow item={item} connected={connected} models={state.models} approving={approving} buildCap={state.buildCap}
			approveError={item.kind === "approve" && approveError?.plan === item.plan ? approveError.text : undefined}
			questionErrors={item.kind === "planner" && item.session ? questionErrors[item.session] : undefined}
			onOpenThread={openThread} onOpenReview={openReview} onOpenPlan={readRevision}
			onAnswer={(session, questionId, answers) => void answer(session, questionId, answers)}
			onApprove={(planId, choice) => void approveBuild(planId, choice, false)} />
	), [connected, state.models, state.buildCap, approving, approveError, questionErrors]);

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

	const homeWork = {
		placed: work.placement.placed, render: renderWork, ...(work.announce ? { announce: work.announce } : {}),
		...(work.placement.heading !== undefined ? { heading: work.placement.heading } : {}), ...(work.gathered !== undefined ? { gathered: work.gathered } : {}),
	};

	return (
		<div className="app" data-threads={threadsOpen || undefined} data-plans={plansOpen || undefined}>
			{threadsOpen && (
				<ThreadList threads={rows} activeId={activeRow?.id} error={state.error} onSelect={setActiveKey}
					onClose={(key) => void closeSession(key)} onRename={(id, title) => void renameThread(id, title)} />
			)}
			<div className="centre">
				{error && <p className="error app-alert" role="alert">{error}</p>}
				{/* M9a: with nothing selected and no Home, the way in is Home. */}
				{!activeRow && !sessions.some(homeAlive) && <StartHome starting={homeStart.starting} error={homeStart.error} onStart={(cli) => void startHome(cli, true)}
					{...(work.placement.placed.length ? { work: work.placement.placed.map((p) => <li key={p.item.key}>{renderWork(p.item)}</li>) } : {})} />}
				<p className="visually-hidden" role="status">{said}</p>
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
					const chat = session.id ? chats[session.id] : undefined;
					// The panel stays mounted under an open review, so its rows and draft survive the toggle.
					return (
						<SessionPanel key={session.key} session={session} label={row ? threadLabel(row) : ""} active={session.key === activeKey && !review}
							rows={chat?.rows ?? []} hidden={chat?.hidden} questionErrors={session.id ? questionErrors[session.id] : undefined}
							sendError={session.id ? sendErrors[session.id] : undefined}
							onSend={(id, text) => void sendMessage(id, text)} onStop={(id) => window.lokkit.stop(id)}
							onAnswer={(id, questionId, answers) => void answer(id, questionId, answers)}
							onSwitchToPlan={(key) => void switchToPlan(key)} onSwitchMenu={showSwitchMenu} onSetModel={(key, model, effort) => void setModel(key, model, effort)}
							savedModels={state.models} connected={connected} {...(state.defaults?.planner ? { plannerDefault: state.defaults.planner } : {})}
							proposalErrors={session.id ? proposalErrors[session.id] : undefined} onProposal={onProposal}
							onDismissProposal={(_key, _cardId) => session.id && settleCards(session.id)}
							build={build} onStopBuild={(key) => void closeSession(key)} onReview={(id) => void loadReview(id)}
							login={logins[session.cli]} onSignIn={(cli) => void signIn(cli)} onCheckSignIn={(cli) => void checkSignIn(cli)}
							{...(build ? planActions(build) : {})} {...(session.key === home?.key ? { work: homeWork } : {})} />
					);
				})}
			</div>
			<SetupCommandDialog open={setup.open} value={state.setupCommand ?? ""} error={setup.error} onSave={saveSetupCommand} onClose={() => setSetup({ open: false })} />
			<DefaultsDialog open={defaultsOpen} defaults={state.defaults ?? {}} lists={state.models ?? {}} connected={connected} onSave={saveDefaults} onClose={() => setDefaultsOpen(false)} />
			<McpServersDialog open={mcp.open} servers={mcp.servers} allowed={mcp.allowed} error={mcp.error} onSave={saveMcpAllowlist} onClose={() => setMcp({ open: false, allowed: [] })} />
			{plansOpen && (
				<PlansPane state={state} activeThreadId={activeThreadId} onApprove={(planId, choice) => void approveBuild(planId, choice)} busy={approving} error={approveError?.text} connected={connected}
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

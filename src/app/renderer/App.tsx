import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { AgentStatus, AppSettingsView, AuthStatus, BuildView, ChatEvent, Cli, MenuCommand, ModelOption, OfferResult, OpenProjectResult, OrderView, ProjectInfo, ProjectStateView, SendResult, SessionInfo, SessionResult, SettingsSection } from "../main/policy.ts";
import type { RecentProjects } from "../main/opening.ts";
import type { CommandName } from "../main/copy.ts";
import { Agents, type AgentStatuses } from "./Agents.tsx";
import type { MergeProps } from "./ApprovalCards.tsx";
import type { OfferProps } from "./Offer.tsx";
import { droppedFolder, OpenProject, PICKING } from "./OpenProject.tsx";
import { BuildReview, type ReviewData } from "./BuildReview.tsx";
import { answerQuestion, applyChatEvent, chatFrom, EMPTY_CHAT, savedChat, settleProposals, withHistory, type ChatState } from "./chat.ts";
import { addAttachments, attachedLine, collectFiles, draftOf, IMAGE_TYPES, LINK_DROPPED, messageText, type ComposerAction, type DraftAttachment, type DroppedItem, type ObjectItem } from "./attach.ts";
import { dropZone, editStep, type ComposerAttachments, type ComposerMentions, type ComposerCommands, type ComposerObjects, type ComposerSkills, type ComposerSnippets, type FieldHandle } from "./Chat.tsx";
import { draftHasContent, draftMessage, EMPTY_DRAFT, withoutSent, type Draft } from "./draft.ts";
import { proposalAction, type ProposalAction } from "../main/proposals.ts";
import { homeAlive, isRunning, PastThreadPanel, SessionPanel, SignIn, StartConversation, type AgentChoice, type LoginView, type SessionStatus, type SessionView } from "./SessionPanel.tsx";
import { PlanCard } from "./PlanCard.tsx";
import { focusPlans, PlansPane, PLANS_WIDE, plansVisible, type BuildChoice, type PlansChoice } from "./PlansPane.tsx";
import { isSuggestion, planAlone, type GitView } from "./SessionPanel.tsx";
import { lastSection, rememberSection, Settings, type SettingsHold, type SnippetsApi } from "./Settings.tsx";
import type { AskedSignIn } from "./SettingsConnections.tsx";
import { checkoutWait, CLI_LABELS, CLIS, commitWait, conversationName, MODE_LIMITS, threadLabel } from "./labels.ts";
import { focusThreads, ThreadList } from "./ThreadList.tsx";
import { UsagePanel, UsageProvider, type Using } from "./UsagePanel.tsx";
import { GitPane, useGitReads } from "./GitPane.tsx";
import { useGitWork } from "./GitPanels.tsx";
import { SwitchDialog, useSwitch } from "./SwitchDialog.tsx";
import {
	gatherWork, mergesInto, needsCount, needsYou, NO_WORK, othersNeedingYou, placeWork, plansNeedingYou, pruneAnswered, returnAction, savedLabel, tabReport, withCards, workAnnouncement, workByConversation, workerOf, workItems,
	isAnswered as isAnsweredIn, type Answered, type WorkerItem, type WorkerTab, type WorkItem, type WorkPlacement,
} from "./work.ts";
import { FOLD_HEIGHT, GroupCard } from "./GroupCard.tsx";
import { WorkRow, workStateWords, type WorkAsksProps } from "./Work.tsx";
import { BuildActions, buildEndedLine, BuildResume, BuildTasksTab, PlannerActions, PlannerEnded, PlannerNotes, PlannerPlan, SavedLog, shownPlan, WorkerModal, workerTab, type WaitingItem, type WorkerDetails } from "./WorkerModal.tsx";
import { isResumable, threadRows } from "./rows.ts";

/** A Build's review in this window, for its WorkerModal's Review tab: what was last loaded. */
interface ReviewState {
	loading: boolean;
	review?: ReviewData;
	error?: string;
	/** What the last Merge did. */
	notice?: string;
	busy?: "merge" | "changes";
	/** Why the last Request changes was refused: under its text box. */
	askError?: string;
}

/** M10b: the worker the WorkerModal shows: a planner by its thread (a session id), or a Build. */
type ModalWorker = { kind: "planner"; thread: string; plan?: string } | { kind: "build"; build: string };

let nextKey = 0;
// Ids for the notice rows the page adds itself, such as "Session ended".
let nextNotice = 0;
const EMPTY_STATE: ProjectStateView = { threads: [], plans: [], notes: [], builds: [] };

/** A running tab's state from its agent's: null for ended and error, which the exit event settles. */
function fromAgent(status: AgentStatus | undefined): SessionStatus | null {
	return status === "starting" || status === "idle" || status === "working" || status === "waiting" ? status : null;
}

/** What came of a message sent as text: why it couldn't go, when the server says so. */
const sentResult = (sent: boolean | SendResult, gone: string): SendResult => (typeof sent === "object" ? sent : sent ? { ok: true } : { ok: false, error: gone });

const exitText = (exitCode: number | null) => (exitCode === null ? "Session ended." : `Session ended (exit ${exitCode})`);

/**
 * What's selected after the selected tab closes. A stopped Build stays selected, as its paused thread:
 * Resume, Review and Discard are there. A closed conversation stays selected as its own saved row (M10a);
 * one that never started shows the bare composer. Any other tab hands the selection to the tab that took its place.
 */
export function selectionAfterClose(closed: Pick<SessionView, "id" | "mode">, rest: readonly { key: string }[], index: number): string | undefined {
	if ((closed.mode === "build" || closed.mode === "home") && closed.id) return closed.id;
	if (closed.mode === "home") return undefined;
	return rest[Math.min(index, rest.length - 1)]?.key;
}

/** M11a: the bare composer's key among the Composers' attachment lists. */
const START_KEY = "start";

export function App() {
	// Undefined until main has said which project this window has, if any.
	const [project, setProject] = useState<ProjectInfo | null>();
	// The open screen: the saved projects, once read; what main is opening (OpenProject's `busy`); the folder it refused
	// last, whose message is `error`; and the conversation the user picked there, until the project's state arrives.
	const [recents, setRecents] = useState<RecentProjects>();
	const [opening, setOpening] = useState<string>();
	const [refusedFolder, setRefusedFolder] = useState<{ name: string; reason: string; error: string }>();
	const openOn = useRef<string>(undefined);
	const [error, setError] = useState<string>();
	const [sessions, setSessions] = useState<SessionView[]>([]);
	const [activeKey, setActiveKey] = useState<string>();
	// Each session's chat, by its id: kept while its panel is hidden, dropped when its tab closes.
	const [chats, setChats] = useState<Record<string, ChatState>>({});
	// Why an answer or a message was refused: by session id, then question id.
	const [questionErrors, setQuestionErrors] = useState<Record<string, Record<string, string>>>({});
	// M8c: the server's refusal of a proposal card's last click, by session id, then card id.
	const [proposalErrors, setProposalErrors] = useState<Record<string, Record<string, string>>>({});
	// M10c: a Commit sent and not yet answered, and the server's refusal of an offer's last click, by offer id.
	const [offerBusy, setOfferBusy] = useState<Record<string, boolean>>({});
	const [offerErrors, setOfferErrors] = useState<Record<string, string>>({});
	const [sendErrors, setSendErrors] = useState<Record<string, string>>({});
	// M11b: by session id, the picked skills the server last said its agent can't use.
	const [unavailable, setUnavailable] = useState<Record<string, string[]>>({});
	// M10b: the worker open in the WorkerModal (one at a time) and its tab; the rows the user answered, by item key
	// with the attention each had (work.ts Answered); saved logs read with thread:log, by thread id (undefined: loading,
	// null: no saved record).
	const [modal, setModal] = useState<{ worker: ModalWorker; tab: WorkerTab }>();
	const [answered, setAnswered] = useState<Answered>(() => new Map());
	const [logs, setLogs] = useState<Record<string, ChatEvent[] | null>>({});
	const [workerBusy, setWorkerBusy] = useState<Record<string, "stop" | "end" | "discard" | "approve" | "dismiss" | "clear">>({});
	/** Request changes… per Build: the note and whether its box is open, kept until the window closes. */
	const [asks, setAsks] = useState<Record<string, { note: string; open: boolean }>>({});
	useEffect(() => {
		if (!modal) setAsks({});
	}, [modal === undefined]);
	const patchAsk = (buildId: string, change: Partial<{ note: string; open: boolean }>) =>
		setAsks((all) => ({ ...all, [buildId]: { ...(all[buildId] ?? { note: "", open: false }), ...change } }));
	/** A refused Clear draft (by planner thread) or Dismiss (by Build id), until the next try. */
	const [workerErrors, setWorkerErrors] = useState<Record<string, string>>({});
	// Each CLI's login in this window (M7 task 12).
	const [logins, setLogins] = useState<Partial<Record<Cli, LoginView>>>({});
	const loggingIn = useRef(new Set<Cli>());
	// Each agent's status, as its own status command last said; none until it's first checked. Worked out from it: the
	// agents signed in (M9a: what Home's PlanHandoff card offers), those not found (L30), and those still being checked.
	const [agents, setAgents] = useState<AgentStatuses>({});
	const { connected, missing, checking } = useMemo(() => ({
		connected: CLIS.filter((cli) => agents[cli]?.signedIn), missing: CLIS.filter((cli) => agents[cli]?.missing), checking: CLIS.filter((cli) => !agents[cli]),
	}), [agents]);
	// M10a: the bare composer: its kept draft, the agent picked for it (none: the project's default), its pending
	// start and refusal, and the agent whose sign-in sends the draft once. Which project has had its latest conversation
	// selected on open; what the status region says.
	const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
	const [pick, setPick] = useState<AgentChoice>();
	const [start, setStart] = useState<{ busy?: boolean; error?: string; signIn?: Cli }>({});
	const starting = useRef(false);
	const sendAfterSignIn = useRef<Cli | null>(null);
	const startField = useRef<FieldHandle>(null);
	// What the project needs before a Build, for the first-message screen: asked once, when that screen first shows, and
	// again on Check again. "Not now" puts it away until the window closes.
	const [git, setGit] = useState<{ view?: GitView; busy: boolean; hidden: boolean }>({ busy: false, hidden: false });
	const gitAsked = useRef(false);
	// Welcome and agents shows over the open project, which stays mounted behind it with its drafts and sessions.
	const [settingUp, setSettingUp] = useState(false);
	// Settings covers the project or the open screen the same way; undefined while it's closed. The saved projects, read
	// each time it opens, and what had the focus, which gets it back.
	const [settings, setSettings] = useState<{ section: SettingsSection; project?: string; snippet?: string; signIn?: AskedSignIn }>();
	/** What is open on the page and may not be saved: asked before the page closes or changes. */
	const settingsHold = useRef<SettingsHold>(null);
	const [saved, setSaved] = useState<RecentProjects>();
	/** The whole app's settings: read once, then after a change in any tab. */
	const [appSettings, setAppSettings] = useState<AppSettingsView>();
	useEffect(() => {
		const off = window.lokkit.onSettings(setAppSettings);
		// A change told meanwhile is newer.
		void window.lokkit.getSettings().then((read) => read.ok && setAppSettings((now) => now ?? read.settings));
		return off;
	}, []);
	const settingsFrom = useRef<Element>(null);
	// M11c: each conversation Composer's field, by session key, for the File menu's Save as Snippet….
	const fields = useRef(new Map<string, FieldHandle>());
	const [focusStart, setFocusStart] = useState(0);
	const selectedOnOpen = useRef<string | null>(null);
	const [said, setSaid] = useState("");
	// M11a: each Composer's attachments before Send, by session key ("start" for the bare composer, whose
	// list a refused start keeps); why the last ones were refused; pasted images still saving; where a drag is.
	const [attached, setAttached] = useState<Record<string, DraftAttachment[]>>({});
	const attachedNow = useRef<Record<string, DraftAttachment[]>>({});
	const [attachErrors, setAttachErrors] = useState<Record<string, string>>({});
	const [saving, setSaving] = useState<Record<string, number>>({});
	const [dragging, setDragging] = useState<string | null>(null);
	const know = (cli: Cli, status: AuthStatus) => setAgents((all) => ({ ...all, [cli]: status }));
	/** A login or a start said whether the agent is signed in; its version is still the one read before. */
	const connect = (cli: Cli, signedIn: boolean) => setAgents(({ [cli]: was, ...rest }) => ({ ...rest, [cli]: { signedIn, ...(was?.version ? { version: was.version } : {}) } }));
	const [state, setState] = useState<ProjectStateView>(EMPTY_STATE);
	const [threadsOpen, setThreadsOpen] = useState(true);
	// The library is hidden until the user shows it, and again when the window crosses 1,200 px (PlansPane.tsx plansVisible).
	const [width, setWidth] = useState(() => window.innerWidth);
	const [plansChoice, setPlansChoice] = useState<PlansChoice>();
	useEffect(() => {
		const resized = () => setWidth(window.innerWidth);
		window.addEventListener("resize", resized);
		return () => window.removeEventListener("resize", resized);
	}, []);
	const plansOpen = plansVisible(width, plansChoice);
	const plansOverlay = plansOpen && width < PLANS_WIDE;
	/** Shows or hides the library: the user's choice, made on this side of 1,200 px. A function flips what shows. */
	const setPlansOpen = (shown: boolean | ((open: boolean) => boolean)) => setPlansChoice((choice) => {
		const now = window.innerWidth;
		return { shown: typeof shown === "function" ? shown(plansVisible(now, choice)) : shown, wide: now >= PLANS_WIDE };
	});
	// M10a: the bare composer starts on the project's conversation default, or the first signed-in agent.
	const choice: AgentChoice = pick ?? state.defaults?.home ?? { cli: connected[0] ?? "claude" };
	const current = useRef({ project, opening, agents, sessions, activeKey, state, chats, draft, choice, modal, settingUp, settings });
	current.current = { project, opening, agents, sessions, activeKey, state, chats, draft, choice, modal, settingUp, settings };
	// When each session started: the time in an unnamed thread's label until it's saved.
	const started = useRef(new Map<string, string>());
	// Past threads being resumed, and why a resume failed, by thread id.
	const [resuming, setResuming] = useState<Record<string, { busy: boolean; error?: string }>>({});
	const resumingNow = useRef(new Set<string>());
	// L29: planners being ended, so a second press before a re-render does nothing.
	const ending = useRef(new Set<string>());
	// The plans already seen, so a new one can be announced in its session's header; null until the first state.
	const seenPlans = useRef<Set<string> | null>(null);
	// Sessions being switched to another agent; checked synchronously, unlike React state, so a second
	// switch before a re-render does nothing.
	const switching = useRef(new Set<string>());
	// Builds: the plan whose Build is starting, and each Build's review.
	const [approving, setApproving] = useState<string>();
	// Why the last approval was refused, and of which plan: Home's card shows it only under its own plan.
	const [approveError, setApproveError] = useState<{ plan: string; text: string }>();
	const [reviews, setReviews] = useState<Record<string, ReviewState>>({});
	const busyBuilds = useRef(new Set<string>());
	// Plan changes: each proposal delivered once, by Build and time; the plan Read revision opens; docs setup.
	const deliveries = useRef(new Set<string>());
	const [docs, setDocs] = useState<{ busy: boolean; error?: string; notice?: string }>({ busy: false });
	// Events for a session the page has dropped are discarded, not kept forever (review F10). Events
	// for one it hasn't added yet are kept: a session's first events come before its start resolves.
	const dropped = useRef(new Set<string>());
	// Each session's last state from its agent, so a tab added after it arrived starts in it.
	const agentStatus = useRef(new Map<string, AgentStatus>());
	// How many turns of each agent have ended in this window: UsageProvider reads its limits again after one.
	const [turns, setTurns] = useState<Partial<Record<Cli, number>>>({});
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
		const was = agentStatus.current.get(id);
		agentStatus.current.set(id, event.status);
		if ((was === "working" || was === "waiting") && event.status !== "working" && event.status !== "waiting") {
			const cli = current.current.sessions.find((s) => s.id === id)?.cli;
			if (cli) setTurns((all) => ({ ...all, [cli]: (all[cli] ?? 0) + 1 }));
		}
		// Why the agent stopped; the exit event that follows ends the tab.
		if (event.status === "error" && event.error) notice(id, "error", event.error);
		const next = fromAgent(event.status);
		if (next) setSessions((list) => list.map((s) => (s.id === id && (isRunning(s.status) || s.status === "starting") ? { ...s, status: next } : s)));
	}

	/** L10: what refused the last Send of Composer `key`, gone once the message or its agent isn't what it was. */
	function clearRefusal(key: string) {
		if (key === START_KEY) return setStart((now) => (now.error === undefined ? now : (({ error: _old, ...rest }) => rest)(now)));
		const id = current.current.sessions.find((s) => s.key === key)?.id;
		if (id) setSendErrors((all) => (id in all ? (({ [id]: _old, ...rest }) => rest)(all) : all));
	}
	const edited = (key: string) => {
		clearRefusal(key);
		setAttachErrors((all) => (key in all ? (({ [key]: _old, ...rest }) => rest)(all) : all));
	};

	/** M11a: a Composer's new list, said in the status region; `error` is why some were left out. */
	function putAttached(key: string, next: DraftAttachment[], error?: string) {
		clearRefusal(key);
		attachedNow.current = { ...attachedNow.current, [key]: next };
		setAttached(attachedNow.current);
		setAttachErrors(({ [key]: _old, ...rest }) => (error ? { ...rest, [key]: error } : rest));
		setSaid(error ?? attachedLine(next.length));
	}

	function attachTo(key: string, more: readonly DraftAttachment[], refused?: string) {
		const { list, error } = addAttachments(attachedNow.current[key] ?? [], more);
		putAttached(key, list, refused ?? error);
	}

	/** M11a: dropped or pasted files: by their paths, and an image with none saved first. */
	async function attachFiles(key: string, items: readonly DroppedItem[]) {
		const pending = items.filter(({ file, directory }) => !directory && IMAGE_TYPES.includes(file.type) && !window.lokkit.pathFor(file)).length;
		const count = (n: number) => setSaving(({ [key]: now = 0, ...rest }) => (now + n > 0 ? { ...rest, [key]: now + n } : rest));
		count(pending);
		try {
			const { added, error } = await collectFiles(items, window.lokkit);
			attachTo(key, added, error);
		} finally {
			count(-pending);
		}
	}

	/** M11a: Attach and File → Attach Files…: the native dialog, for the Composer `key`. */
	async function pickFor(key: string) {
		const picked = await window.lokkit.pickAttachments();
		if (picked.length) attachTo(key, picked.map(({ path, kind }) => draftOf(path, kind)));
	}

	/** M11a: what Composer `key` is given for its attachments. */
	const attachmentsFor = (key: string): ComposerAttachments => ({
		attached: attached[key] ?? [],
		onAttached: (next) => putAttached(key, next),
		onAttach: () => void pickFor(key),
		onFiles: (items) => void attachFiles(key, items),
		dragging: dragging === key,
		saving: saving[key] ?? 0,
		...(attachErrors[key] ? { error: attachErrors[key] } : {}),
		thumbs: window.lokkit.thumb,
	});
	/** M11a: the @ list's search: a session's own folder, else the open project. */
	const mentionsFor = (id?: string): ComposerMentions => ({ search: (query) => window.lokkit.searchFiles(query, id) });
	const dropFor = (key: string) => dropZone((items) => void attachFiles(key, items), (over) => setDragging((now) => (over ? key : now === key ? null : now)),
		() => {
			clearRefusal(key);
			setAttachErrors((all) => ({ ...all, [key]: LINK_DROPPED }));
		});

	/** The session of the worker the WorkerModal shows, if it has one in this window. */
	function openWorkerSession(): SessionView | undefined {
		const { modal, sessions: all, state: now } = current.current;
		if (!modal) return undefined;
		const { worker } = modal;
		const thread = worker.kind === "planner" ? worker.thread : now.builds.find((b) => b.id === worker.build)?.thread;
		return all.find((s) => s.id === thread);
	}

	/** M11a: the Composer File → Attach Files… is for: the WorkerModal's running worker, else the centre's conversation, else the bare composer. */
	function attachTarget(): string | undefined {
		const { modal, sessions: all, activeKey: key, project: open } = current.current;
		if (!open) return undefined;
		if (modal) {
			const session = openWorkerSession();
			return session && isRunning(session.status) ? session.key : undefined;
		}
		if (key === undefined) return START_KEY;
		const session = all.find((s) => s.key === key);
		return session && isRunning(session.status) ? session.key : undefined;
	}

	/**
	 * M11b: text alone goes as before; with skills or objects, as parts, which the server may ask about.
	 * Answers whether the server took it: only then does the Composer clear what was sent.
	 */
	async function sendMessage(id: string, draft: Draft, paths: readonly string[] = []): Promise<boolean> {
		const message = draftMessage(draft);
		const gone = "Lokkit couldn't send that message: the session isn't running.";
		const result = "text" in message
			? sentResult(await window.lokkit.send(id, messageText(message.text, paths.length), paths), gone)
			: ((await window.lokkit.sendParts(id, message.parts, paths)) || { ok: false as const, error: gone });
		setSendErrors(({ [id]: _old, ...rest }) => (result.ok ? rest : { ...rest, [id]: result.error }));
		setUnavailable(({ [id]: _old, ...rest }) => (!result.ok && result.unavailable?.length ? { ...rest, [id]: result.unavailable } : rest));
		return result.ok;
	}

	/** M11b: the attachments a taken message carried leave its Composer; any added since stay. */
	function dropSent(key: string, paths: readonly string[]) {
		if (paths.length) putAttached(key, (attachedNow.current[key] ?? []).filter((a) => !paths.includes(a.path)));
	}

	/** M11b: the skills the agent of a session, or the one picked for the bare composer, can use. */
	const skillsFor = (target: { cli: Cli } | { id: string }, cli: Cli): ComposerSkills => ({ agent: CLI_LABELS[cli], list: () => window.lokkit.listSkills(target) });
	/** M11c: Settings' Snippets section's requests: by name and revision, never a path; a delete is confirmed natively by the server. */
	const snippetsApi: SnippetsApi = {
		list: () => window.lokkit.listSnippets(), read: (name) => window.lokkit.readSnippet(name), create: (name, text) => window.lokkit.createSnippet(name, text),
		save: (name, revision, text, newName) => window.lokkit.saveSnippet(name, revision, text, newName), remove: (name, revision) => window.lokkit.removeSnippet(name, revision),
		reveal: () => window.lokkit.revealSnippets(),
	};
	const fieldOf = (key: string): FieldHandle | null => (key === START_KEY ? startField.current : fields.current.get(key) ?? null);
	/** Save as Snippet: a new snippet with that Composer's text only; its draft stays as it was. */
	const saveAsSnippet = (text: string) => openSettings("snippets", text);
	/** M11c: the Composer File → Save as Snippet… reads: the WorkerModal's worker, else the centre's conversation, else the bare composer. */
	function snippetTarget(): string {
		return openWorkerSession()?.key ?? current.current.activeKey ?? START_KEY;
	}

	/** M11c: the user's snippets, the same in every Composer: names listed, a pick's text read fresh. */
	const snippets: ComposerSnippets = { list: () => window.lokkit.listSnippets(), read: (name) => window.lokkit.readSnippet(name) };
	/** M11c: a live session's own commands; a worker's Chat tab leaves out those that need arguments (the WorkerModal holds focus). */
	const commandsFor = (id: string, cli: Cli, worker: boolean): ComposerCommands => ({
		session: id, agent: CLI_LABELS[cli], list: () => window.lokkit.listCommands(id), run: (command, args) => window.lokkit.runCommand(id, command, args), ...(worker ? { prompts: false } : {}),
	});

	/** M11b: the plans, conversations and Builds the @ list offers, by what the window shows; a pick asks the server for the snapshot. */
	const objectItems = useMemo((): ObjectItem[] => [
		...state.plans.filter((plan) => plan.status !== "cleared").map((plan): ObjectItem => ({ kind: "plan", id: plan.id, name: plan.title, status: plan.status })),
		...state.threads.filter((thread) => thread.mode !== "build").map((thread): ObjectItem => ({ kind: "thread", id: thread.id, name: conversationName(thread), status: thread.mode === "plan" ? "planner" : "" })),
		...state.builds.map((build): ObjectItem => ({ kind: "build", id: build.id, name: state.plans.find((plan) => plan.id === build.plan)?.title ?? build.plan, status: build.status })),
	], [state.plans, state.threads, state.builds]);
	const objects: ComposerObjects = { items: objectItems, snapshot: (kind, id) => window.lokkit.snapshot(kind, id) };

	/**
	 * M11b: the / list's actions: each opens existing UI, the project's settings on their page, and sends nothing. A worker's Chat tab offers Attach Files… only: the WorkerModal holds focus.
	 */
	const actionsFor = (key: string, worker: boolean): ComposerAction[] => [
		{ id: "attach", run: () => void pickFor(key) },
		...(worker ? [] : [
			{ id: "plans", run: showPlans },
			{ id: "defaults", run: () => openSettings("defaults") },
			{ id: "setup", run: () => openSettings("builds") },
			{ id: "connections", run: () => openSettings("connections") },
		] satisfies ComposerAction[]),
	];

	async function answer(id: string, questionId: string, answers: Record<string, string>): Promise<boolean> {
		const accepted = await window.lokkit.answer(id, questionId, answers);
		if (accepted) setChats((all) => (all[id] ? { ...all, [id]: answerQuestion(all[id], questionId, answers) } : all));
		setQuestionErrors((all) => {
			const { [questionId]: _old, ...rest } = all[id] ?? {};
			return { ...all, [id]: accepted ? rest : { ...rest, [questionId]: "Lokkit couldn't send your answer: the agent isn't waiting for it." } };
		});
		return accepted;
	}

	/** One click on a card: the card then follows Lokkit's own events. `ask` says why it did nothing. */
	async function answerCard(id: string, card: string, ask: () => Promise<string | undefined>): Promise<void> {
		const say = (error?: string) => setQuestionErrors((all) => {
			const { [card]: _old, ...rest } = all[id] ?? {};
			return { ...all, [id]: error ? { ...rest, [card]: error } : rest };
		});
		say();
		const error = await ask();
		if (error) say(error);
	}

	/** The one click that sends an email, or doesn't: its card's id and yes or no. */
	const answerEmail = (id: string, emailId: string, send: boolean) => answerCard(id, emailId, async () =>
		await window.lokkit.answerEmail(id, emailId, send).catch(() => false) ? undefined : "Lokkit couldn't send your answer: the agent isn't waiting for it.");

	/** The one click that makes a proposed connection change, or doesn't: the card's id alone. */
	const answerConnections = (id: string, card: string, approve: boolean) => answerCard(id, card, async () => {
		const result = await (approve ? window.lokkit.approveConnections(card) : window.lokkit.declineConnections(card)).catch(() => ({ ok: false as const, error: "Lokkit couldn't take your answer. Try again." }));
		return result.ok ? undefined : result.error;
	});

	/** The one click that starts a large feature: its card's id alone. A message in its place ends the card. */
	const approveSplit = (id: string, card: string) => answerCard(id, card, async () => {
		const result = await window.lokkit.approveSplit(card).catch(() => ({ ok: false as const, error: "Lokkit couldn't take your answer. Try again." }));
		return result.ok ? undefined : result.error;
	});
	/** The one click on a card about git, a switch or a merged clash: its id, and yes or no. */
	const clickGit = async (card: string, yes: boolean): Promise<string | undefined> => {
		const result = await window.lokkit.answerGit(card, yes).catch(() => ({ ok: false as const, error: "Lokkit couldn't take your answer. Try again." }));
		return result.ok ? undefined : result.error;
	};
	const answerGit = (id: string, card: string, yes: boolean) => answerCard(id, card, () => clickGit(card, yes));
	const replySplit = async (id: string, text: string): Promise<string | undefined> => {
		const sent = sentResult(await window.lokkit.send(id, text).catch(() => false as const), "Lokkit couldn't send your reply: the session isn't running.");
		return sent.ok ? undefined : sent.error;
	};

	/** Reads the open screen's list; one that can't be read again keeps the last one shown, with the reason. */
	async function readRecents() {
		const next = await window.lokkit.recentProjects();
		setRecents((shown) => (next.error !== undefined && shown ? { ...shown, error: next.error } : next));
	}

	/** Opens a project one of main's ways. `busy` is what was pressed; `conversation`, the one to open it on. */
	async function openProject(busy = PICKING, ask: () => Promise<OpenProjectResult> = window.lokkit.openProject, conversation?: string) {
		if (current.current.opening !== undefined) return;
		setOpening(busy);
		setError(undefined);
		try {
			const result = await ask();
			if (result.status === "opened") {
				openOn.current = conversation;
				setProject(result.project);
			}
			if (result.status === "error") {
				setError(result.error);
				setRefusedFolder(result.refused && { ...result.refused, error: result.error });
			}
			// A folder may have gone, or a located project's state moved to another tab's.
			if (!current.current.project && (result.status === "error" || result.status === "elsewhere")) await readRecents();
		} finally {
			setOpening(undefined);
		}
	}

	/** A drop on First run: one folder opens; anything else says why not. Nothing while main is opening something. */
	function dropProject(items: DroppedItem[]) {
		if (current.current.opening !== undefined) return;
		const dropped = droppedFolder(items);
		if ("error" in dropped) setError(dropped.error);
		else void openProject(PICKING, () => window.lokkit.openDropped(dropped.file));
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
	 * M10c: Commit on an offer, with the message the card shows. The server waits for the checkout and pushes
	 * the state; a refusal stays on the card with the message kept. Cancel on the wait answers "canceled", said by nothing.
	 */
	async function commitOffer(id: string, message: string): Promise<void> {
		setOfferBusy((all) => ({ ...all, [id]: true }));
		setOfferErrors(({ [id]: _, ...rest }) => rest);
		let result: OfferResult;
		try {
			result = await window.lokkit.commitOffer(id, message);
		} catch {
			result = { ok: false, error: "Lokkit couldn't reach its server. Try again." };
		}
		setOfferBusy(({ [id]: _, ...rest }) => rest);
		if (!result.ok && !result.canceled) setOfferErrors((all) => ({ ...all, [id]: result.error }));
	}

	/** M10c: Not now. The offer stays, with a single Commit. */
	async function declineOffer(id: string): Promise<void> {
		setOfferErrors(({ [id]: _, ...rest }) => rest);
		let result: OfferResult;
		try {
			result = await window.lokkit.declineOffer(id);
		} catch {
			result = { ok: false, error: "Lokkit couldn't reach its server. Try again." };
		}
		if (!result.ok) setOfferErrors((all) => ({ ...all, [id]: result.error }));
	}

	const offerProps = useMemo((): OfferProps => ({
		offers: state.offers ?? [], ...(state.checkout ? { checkout: state.checkout } : {}), busy: offerBusy, errors: offerErrors,
		onCommit: (id, message) => void commitOffer(id, message), onDecline: (id) => void declineOffer(id),
		onCancelWait: (id) => void window.lokkit.cancelOfferWait(id),
	}), [state.offers, state.checkout, offerBusy, offerErrors]);

	const mergeWaits = state.git && !("unread" in state.git) && state.git.working?.doing === "pull" && state.git.working.waits ? commitWait(state.checkout?.holder) : undefined;
	const mergeProps = useMemo((): MergeProps => ({
		fixes: state.fixes ?? [], ...(mergeWaits !== undefined ? { waits: mergeWaits } : {}), onAnswer: clickGit, onRead: (card) => window.lokkit.gitFix(card),
	}), [state.fixes, mergeWaits]);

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
			case "set-model":
				result = await setModel(key, action.model, action.effort);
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

	const endLogin = (cli: Cli) => setLogins(({ [cli]: _done, ...rest }) => rest);

	/** Signed in: a bare composer's start that found this agent signed out is sent again, once, with the kept draft (M10a). */
	function signedIn(cli: Cli) {
		connect(cli, true);
		endLogin(cli);
		if (sendAfterSignIn.current !== cli) return;
		sendAfterSignIn.current = null;
		setStart({});
		const kept = current.current.draft;
		const paths = attachedNow.current[START_KEY]?.length ?? 0;
		if ((draftHasContent(kept) || paths > 0) && !planAlone(kept, paths)) void startConversation(kept);
	}

	// Sign in…: main starts the CLI's own login; its lines arrive meanwhile, and the status is read again when it exits.
	async function signIn(cli: Cli) {
		if (loggingIn.current.has(cli)) return;
		loggingIn.current.add(cli);
		patchLogin(cli, { busy: true, checking: false, lines: [], error: undefined });
		try {
			const result = await window.lokkit.signIn(cli);
			if ("terminal" in result) patchLogin(cli, { busy: false, terminal: result.terminal });
			else if (result.signedIn) signedIn(cli);
			else if (result.canceled) endLogin(cli);
			else patchLogin(cli, { busy: false, error: result.error ?? `Still not signed in to ${CLI_LABELS[cli]}.` });
		} finally {
			loggingIn.current.delete(cli);
		}
	}

	/** Asks what a Build needs. A check that failed shows no note; a project that was ready all along says nothing. */
	async function checkGit(again: boolean) {
		setGit((g) => ({ ...g, busy: true }));
		const result = await window.lokkit.gitCheck().catch(() => undefined);
		setGit((g) => ({ ...g, busy: false, view: result?.ok && (result.need || again) ? result : undefined }));
	}

	/** The no-agent note's "Set up an agent". */
	function openSetup() {
		// Before anything else: a sign-in there must never send the kept draft. Only Send starts an agent (invariant 1).
		sendAfterSignIn.current = null;
		setStart({});
		setSettingUp(true);
		for (const cli of CLIS) if (!current.current.agents[cli]?.signedIn) void checkSignIn(cli, true);
	}

	function showSection(section: SettingsSection, snippet?: string, signIn?: AskedSignIn) {
		rememberSection(section);
		setSettings((now) => ({ section, ...(now?.project !== undefined ? { project: now.project } : {}), ...(snippet !== undefined ? { snippet } : {}), ...(signIn ? { signIn } : {}) }));
	}
	/** Runs `then` at once, or once the user discards what isn't saved on the page. */
	const leaving = (then: () => void) => (settingsHold.current ? settingsHold.current.leave(then) : then());
	const closeSettings = () => leaving(() => setSettings(undefined));

	/** The page every setting is on, at the section `asked` for or the one used last. A dialog left open in the hidden app would block the page. */
	function openSettings(asked?: SettingsSection, snippet?: string, signIn?: AskedSignIn) {
		if (document.querySelector("dialog[open]:not(.worker-modal)")) return;
		if (current.current.modal) flushSync(() => setModal(undefined));
		if (!current.current.settings) settingsFrom.current = document.activeElement;
		showSection(asked ?? lastSection(), snippet, signIn);
		void window.lokkit.recentProjects().then(setSaved);
	}
	useLayoutEffect(() => {
		if (settings) return;
		(settingsFrom.current as HTMLElement | null)?.focus({ preventScroll: true });
		settingsFrom.current = null;
	}, [settings]);

	/** Sign in… on a chat's line or card: that server's dialog in Settings, then back to where it was asked for, with the focus there. */
	const signInServer = (key: string, server: string) => {
		const { modal } = current.current;
		openSettings("connections", undefined, { server, onDone: () => {
			const from = settingsFrom.current as HTMLElement | null;
			flushSync(closeSettings);
			if (modal) flushSync(() => setModal(modal));
			// The worker window draws its chat afresh.
			const button = modal ? [...document.querySelectorAll<HTMLElement>(".worker-modal [data-sign-in]")].findLast((b) => b.dataset.signIn === server) : from;
			if (button?.isConnected) button.focus();
			else fields.current.get(key)?.focus();
		} });
	};

	/** From Settings: a sign-in there must never send the kept draft, as a refused Send's own would. Only Send starts an agent (invariant 1). */
	const withoutSending = (act: (cli: Cli) => void) => (cli: Cli) => {
		if (sendAfterSignIn.current) {
			sendAfterSignIn.current = null;
			setStart({});
		}
		act(cli);
	};

	// Check again, after installing the agent or signing in from Terminal. What it said before stays until the answer.
	// `afresh`: Lokkit asks by itself, so an agent that still isn't ready isn't told "still".
	async function checkSignIn(cli: Cli, afresh = false) {
		if (loggingIn.current.has(cli)) return;
		loggingIn.current.add(cli);
		const wasMissing = current.current.agents[cli]?.missing;
		patchLogin(cli, { busy: true, checking: true });
		try {
			const status = await window.lokkit.authStatus(cli, true);
			know(cli, status);
			if (status.signedIn) signedIn(cli);
			// Installed since: what's left is to sign in.
			else if (afresh || (wasMissing && !status.missing)) endLogin(cli);
			else patchLogin(cli, { busy: false, checking: false, error: status.missing ? `${CLI_LABELS[cli]} still isn't found on this Mac.` : `Still not signed in to ${CLI_LABELS[cli]}.` });
		} finally {
			loggingIn.current.delete(cli);
		}
	}

	async function switchSession(key: string, target: { cli: Cli; model?: string; effort?: string }): Promise<SessionResult | undefined> {
		const session = current.current.sessions.find((s) => s.key === key);
		if (!session?.id || session.mode === "build" || session.status !== "idle") return undefined;
		// Where it doesn't apply, the Session menu's item does nothing.
		if (target.cli === session.cli) return undefined;
		if (switching.current.has(key)) return undefined;
		switching.current.add(key);
		const id = session.id;
		const to = CLI_LABELS[target.cli];
		// Another agent reports its own models; until it does, the selects wait.
		reported.current.delete(id);
		patch(key, { status: "switching", switchingTo: to, error: undefined, notice: undefined, models: undefined });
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
			// L10: the skills the last agent didn't have; the new one's own list says which it lacks.
			if (result.ok) setUnavailable((all) => (id in all ? (({ [id]: _old, ...rest }) => rest)(all) : all));
			return result;
		} finally {
			switching.current.delete(key);
		}
	}

	async function closeSession(key: string) {
		const { sessions: list, activeKey: active } = current.current;
		const index = list.findIndex((s) => s.key === key);
		if (index === -1) return;
		const session = list[index]!;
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
	 * L29: End planner: ends that planner's session and nothing else. Its panel stays, ended, with its transcript and any
	 * typed draft, so Resume continues both. While it restarts for a plan change or an agent switch, it can't be ended.
	 */
	async function endPlanner(id: string) {
		const session = current.current.sessions.find((s) => s.id === id);
		if (!session || session.mode !== "plan" || session.status === "exited" || session.status === "error" || session.status === "switching" || ending.current.has(id)) return;
		ending.current.add(id);
		try {
			await working(id, "end", async () => {
				await window.lokkit.close(id);
				agentStatus.current.delete(id);
				setSessions((list) => list.map((s) => (s.id === id ? { ...s, status: "exited", exitCode: undefined, error: undefined, notice: undefined } : s)));
			});
		} finally {
			ending.current.delete(id);
		}
	}

	/**
	 * M10a: the bare composer's Send: one session:start with the picked agent, model and effort and the message, which
	 * the agent gets as its first user turn. The conversation is listed and selected only once it has started; a
	 * refusal keeps the draft and shows under it, and a signed-out agent shows its sign-in, which sends the draft once.
	 */
	async function startConversation(sent: Draft) {
		if (!current.current.project || starting.current) return;
		starting.current = true;
		const { cli, model, effort } = current.current.choice;
		setStart({ busy: true });
		setError(undefined);
		try {
			const paths = (attachedNow.current[START_KEY] ?? []).map((a) => a.path);
			const from = model === undefined ? undefined : { model, ...(effort !== undefined ? { effort } : {}) };
			const message = draftMessage(sent);
			const result = "text" in message
				? await window.lokkit.startSession(cli, messageText(message.text, paths.length), from, paths)
				: await window.lokkit.startParts(cli, message.parts, from, paths);
			if (result.ok) {
				addSession(result.session, true, false);
				connect(cli, true);
				// M11a/M11b: what was sent leaves with its pills; anything typed or attached since stays. A refusal keeps both.
				setDraft((now) => withoutSent(now, sent));
				dropSent(START_KEY, paths);
				setPick(undefined);
				setStart({});
				setSaid(`Conversation started with ${CLI_LABELS[cli]}.`);
				return;
			}
			if (result.signedOut) {
				connect(cli, false);
				sendAfterSignIn.current = cli;
			}
			setStart({ error: result.error, ...(result.signedOut ? { signIn: cli } : {}) });
			setSaid(result.error);
		} finally {
			starting.current = false;
		}
	}

	/** M10a: File → New Session and New conversation: nothing selected, so the bare composer shows, its field focused. */
	function newConversation() {
		setActiveKey(undefined);
		setFocusStart((n) => n + 1);
	}

	// Continues a past thread in a new tab, its earlier messages above. Main runs the launch checks and refuses a thread
	// that's already open, in this tab or another.
	async function resumeThread(id: string) {
		// An ended tab of the thread gives way in addSession (L31); a running or starting one is already open.
		if (resumingNow.current.has(id) || current.current.sessions.some((s) => s.id === id && s.status !== "exited" && s.status !== "error")) return;
		resumingNow.current.add(id);
		setResuming((all) => ({ ...all, [id]: { busy: true } }));
		// Events may arrive before the call returns, under the id this thread had before.
		acceptChat(id);
		try {
			const result = await window.lokkit.resumeThread(id);
			if (!result.ok) {
				if (!current.current.sessions.some((s) => s.id === id)) dropChat(id);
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
	 * A resumed one (`history`) shows its earlier messages too. An ended tab of the same thread gives way
	 * to it, and its rows are read afresh from the log. L1: it takes that tab's key, so the panel stays, with the
	 * message typed in it and its attachments.
	 */
	function addSession(session: SessionInfo, select: boolean, history: boolean): string {
		const stale = current.current.sessions.filter((s) => s.id === session.id).map((s) => s.key);
		const key = stale[0] ?? `session-${++nextKey}`;
		started.current.set(key, new Date().toISOString());
		acceptChat(session.id);
		if (stale.length) setChats(({ [session.id]: _old, ...rest }) => rest);
		// Why its last message wasn't sent: the session had ended, and now it runs.
		setSendErrors(({ [session.id]: _old, ...rest }) => rest);
		setSessions((list) => [...list.filter((s) => !stale.includes(s.key)), {
			key, id: session.id, cli: session.cli, mode: session.mode, status: runningStatus(session.id), version: session.version, expectedVersion: session.expectedVersion,
			models: reported.current.get(session.id), model: session.model, effort: session.effort, ...(session.startedBy !== undefined ? { startedBy: session.startedBy } : {}),
		}]);
		// M10b: only a conversation takes the centre; a worker opens in the WorkerModal.
		if (session.mode === "home") setActiveKey((active) => (select || active === session.id ? key : active));
		if (history) void loadHistory(session.id);
		return key;
	}

	const patchReview = (buildId: string, change: Partial<ReviewState>) =>
		setReviews((all) => ({ ...all, [buildId]: { ...(all[buildId] ?? { loading: false }), ...change } }));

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
		patchReview(buildId, { loading: true, error: refused });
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
				// The reload shows what changed since, and keeps the refusal on screen. M10c: a refusal for uncommitted
				// changes is the review's own block, with the open offers, so it isn't said twice.
				patchReview(buildId, { busy: undefined });
				void loadReview(buildId, result.uncommitted ? undefined : [result.error, ...(result.files ?? [])].join("\n"));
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
		patchReview(build.id, { busy: "changes", error: undefined, notice: undefined, askError: undefined });
		const held = current.current.sessions.find((s) => s.id === build.thread && isRunning(s.status));
		if (!held) acceptChat(build.thread);
		try {
			const result = await window.lokkit.requestBuildChanges(build.id, note);
			if (!result.ok) {
				// Refused before anything was touched: the box keeps the text, with the reason under it.
				if (!held) dropChat(build.thread);
				return patchReview(build.id, { busy: undefined, askError: result.error });
			}
			// The note is saved: the box closes and clears.
			patchAsk(build.id, { note: "", open: false });
			if (!result.session.ok) {
				// The Build is paused, or its session didn't take the message: Resume carries the request.
				if (!held) dropChat(build.thread);
				return patchReview(build.id, { busy: undefined, error: `Your request is saved, but the Build's session didn't get it: ${result.session.error}` });
			}
			if (!held) addSession(result.session.session, false, true);
			patchReview(build.id, { busy: undefined });
			// M10b: the request went to the Build's agent; its Chat shows it working on it.
			setModal((open) => (open?.worker.kind === "build" && open.worker.build === build.id ? { ...open, tab: "chat" } : open));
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

	// A new plan from a running session shows in its header: "Plan saved: <title>".
	function onProjectState(next: ProjectStateView) {
		// M10a: no agent starts on open. The most recently active conversation is selected as a past thread, or nothing.
		const opened = current.current.project?.path ?? null;
		if (opened && selectedOnOpen.current !== opened) {
			selectedOnOpen.current = opened;
			const homes = next.threads.filter((t) => t.mode === "home").sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
			// The one clicked on the open screen, if it's still there; used once.
			const latest = homes.find((t) => t.id === openOn.current) ?? homes[0];
			openOn.current = undefined;
			if (latest && current.current.activeKey === undefined) setActiveKey(latest.id);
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
		const { activeKey: active } = current.current;
		// M10b: conversations only; workers aren't in the centre.
		const list = current.current.sessions.filter((s) => s.mode === "home");
		if (list.length === 0) return;
		const index = list.findIndex((s) => s.key === active);
		setActiveKey(list[(index + step + list.length) % list.length]!.key);
	}

	function onCommand(command: MenuCommand) {
		// A menu command leaves Welcome and agents first: a dialog opened in the hidden app would block the page and show
		// nothing. "returned" isn't one: it's Lokkit's own word that the user is back, as from signing in in the browser.
		if (current.current.settingUp && command.type !== "undo" && command.type !== "redo" && command.type !== "returned") flushSync(() => setSettingUp(false));
		if (command.type === "settings") return current.current.settings && !command.section ? closeSettings() : leaving(() => openSettings(command.section));
		if (command.type === "close-settings") return closeSettings();
		if (current.current.settings) {
			if (command.type === "close-session") return;
			// As above: the others act on the app, which has to show first.
			if (command.type !== "undo" && command.type !== "redo" && command.type !== "returned") return leaving(() => {
				flushSync(() => setSettings(undefined));
				commands.current(command);
			});
		}
		// L28: the Session menu acts on what the user sees: the open worker, never the conversation hidden behind it.
		const active = current.current.modal ? openWorkerSession()?.key : current.current.activeKey;
		switch (command.type) {
			case "open-project": return void openProject();
			case "new-conversation": return newConversation();
			case "switch": return void (active && switchSession(active, { cli: command.cli }));
			case "stop": {
				const session = current.current.sessions.find((s) => s.key === active);
				return void (session?.id && isRunning(session.status) && window.lokkit.stop(session.id));
			}
			// L28: ⌘W closes the WorkerModal and ends nothing; behind any other open dialog it does nothing.
			case "close-session":
				if (document.querySelector("dialog[open]:not(.worker-modal)")) return;
				return current.current.modal ? setModal(undefined) : void (active && closeSession(active));
			// L16: the focused field's own undo.
			case "undo":
			case "redo": return editStep(command.type);
			case "next-session": return cycle(1);
			case "previous-session": return cycle(-1);
			case "toggle-threads": return setThreadsOpen((open) => !open);
			case "toggle-plans": return setPlansOpen((open) => !open);
			// F6 leaves the chat for the threads list.
			// M10b: F6 and ⇧F6 do nothing while the WorkerModal is open.
			case "focus-threads": return current.current.modal ? undefined : showThreads();
			case "focus-plans": return current.current.modal ? undefined : showPlans();
			case "returned": return onReturned(command.awayMs);
			case "docs-init": return void initDocs();
			case "save-snippet": {
				if (!current.current.project) return setError("Open a project first, then save a snippet.");
				const key = snippetTarget();
				return saveAsSnippet(fieldOf(key)?.snippetText() ?? "");
			}
			case "attach": {
				if (!current.current.project) return setError("Open a project first, then attach files.");
				const key = attachTarget();
				return void (key && pickFor(key));
			}
		}
	}
	/**
	 * M9c (ADR-0030): the user came back to this project after it changed. Away for the project's away time:
	 * Home's open rows gather under "What now?" after its last row, and a running, idle Home is asked what's
	 * next. The gather is UI only; a skipped or refused request shows nothing.
	 */
	// M10a: a return gathers and asks only the conversation the user lands on: the selected one, when it's live.
	function onReturned(awayMs: number) {
		const { sessions: all, state: now, chats: logs, activeKey: active } = current.current;
		const selected = all.find((s) => s.key === active && s.mode === "home");
		const action = returnAction(awayMs, now.defaults?.awayMinutes, selected);
		if (!action.gather || !selected?.id) return;
		const conversation = selected.id;
		const chat = logs[conversation];
		const count = Math.max(1, (chat?.hidden ?? 0) + (chat?.rows.length ?? 0));
		setWork((all) => {
			const prev = all[conversation];
			if (!prev) return all;
			const placement = gatherWork(prev.placement, count);
			return placement === prev.placement ? all : { ...all, [conversation]: { placement, announce: prev.announce, gathered: (prev.gathered ?? 0) + 1 } };
		});
		if (action.ask) void window.lokkit.whatNow(action.ask).catch(() => undefined);
	}
	const commands = useRef(onCommand);
	commands.current = onCommand;
	const events = useRef(onAgentEvent);
	events.current = onAgentEvent;
	const opened = useRef<(session: SessionInfo) => void>(() => {});
	opened.current = (session: SessionInfo) => {
		// One that has ended is started again: a planner Lokkit reopens for the user's answer about its piece (ADR-0049).
		if (!current.current.sessions.some((s) => s.id === session.id && s.status !== "exited" && s.status !== "error")) addSession(session, false, true);
	};

	// M10a: New Session focuses the bare composer's field once it shows.
	useEffect(() => {
		if (focusStart) startField.current?.focus();
	}, [focusStart]);

	useEffect(() => {
		void window.lokkit.getProject().then(async (open) => {
			if (!open) await readRecents();
			setProject(open);
		});
		// M9a: which agents are signed in, read once; Sign in…, Check again and a signed-out start update it.
		for (const cli of CLIS) void window.lokkit.authStatus(cli).then((status) => know(cli, status), () => know(cli, { signedIn: false, unknown: true }));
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
		// M11a: a file dropped outside a chat column does nothing: the window never opens it.
		const still = (event: Event) => event.preventDefault();
		for (const type of ["dragover", "drop"]) {
			window.addEventListener(type, still);
			unsubscribe.push(() => window.removeEventListener(type, still));
		}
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

	// The Git pane's folder is read while the project is open, also with Conversations hidden.
	useGitReads(project?.path);

	const atStart = Boolean(project) && state !== EMPTY_STATE && activeKey === undefined;
	useEffect(() => {
		if (!atStart || gitAsked.current) return;
		gitAsked.current = true;
		void checkGit(false);
	}, [atStart]);

	// M9b: Home's work rows (ADR-0029): the items from the window's own state, and where they sit in the Home
	// tab's transcript. UI only: nothing here is logged or sent to Home's agent. The same items and placement
	// come back while nothing changed, so a Home delta re-renders no row.
	// M10a: one placement per conversation, keyed by its id, so selecting another and coming back moves nothing.
	// M10b: the selected conversation's rows, live or ended (an ended one's rows go after its saved log's rows).
	const items = useRef<Record<string, readonly WorkItem[]>>({});
	const [work, setWork] = useState<Record<string, { placement: WorkPlacement; announce?: string; gathered?: number }>>({});
	const host = sessions.find((s) => s.key === activeKey && s.mode === "home" && s.id !== null);
	const pastConversation = host ? undefined : state.threads.find((t) => t.id === activeKey && t.mode === "home")?.id;
	const conversation = host?.id ?? pastConversation;
	const switches = useSwitch(state.git, host?.id ?? undefined);
	// The pane says one thing at a time: what the last action came to goes when another begins.
	const gitWork = useGitWork(state.git, state.checkout, threadsOpen, () => switches.alert?.onClose());
	const goTo: typeof switches.go = (target, focusAfter) => {
		gitWork.clear();
		return switches.go(target, focusAfter);
	};
	/** Switch to ‹branch› on an order that waits for it: the same switch as the branch list's. */
	const switchBack = (branch: string, focusAfter: () => void) => goTo({ to: branch, how: "here" }, focusAfter);
	/** Ask the conversation on a pull that clashed: the request goes in the message box of the conversation in view, else of a new one. Only the user's Send sends it (invariant 1). */
	const askConversation = (text: string) => {
		const inView = sessions.some((session) => session.key === activeKey && homeAlive(session));
		// An ended conversation takes no message: the box that starts a new one does.
		if (!inView) flushSync(() => setActiveKey(undefined));
		fieldOf(inView ? activeKey! : START_KEY)?.append(text);
	};
	const asking = state.fixes?.some((fix) => fix.state === "merging" || fix.state === "ready");
	/** Show files on an order that waits for them: the pane's files panel, with nothing over it. */
	const showFiles = () => {
		// Closed first: a dialog gives the focus back to its opener, and holds it until then.
		if (modal) flushSync(() => setModal(undefined));
		setThreadsOpen(true);
		gitWork.showFiles();
	};
	const pastLog = pastConversation === undefined ? undefined : logs[pastConversation];
	const pastChat = useMemo(() => (pastLog ? savedChat(pastLog) : undefined), [pastLog]);
	useEffect(() => {
		if (conversation === undefined) return;
		const chat = host ? chats[conversation] : pastChat;
		// An ended conversation's rows wait for its log, so they go after its last row.
		if (!host && !chat) return;
		const next = workItems(sessions, chats, state, conversation, items.current[conversation]);
		items.current[conversation] = next;
		// After the conversation's first row at the earliest: its open work goes under its first message.
		const count = Math.max(1, (chat?.hidden ?? 0) + (chat?.rows.length ?? 0));
		// M10b: no row lands inside the conversation's running reply; they wait for its turn to end.
		const busy = host?.status === "working";
		setWork((all) => {
			const prev = all[conversation] ?? { placement: NO_WORK };
			const placement = placeWork(prev.placement, conversation, next, count, busy);
			if (placement === prev.placement) return all;
			// M9c: a conversation's first open rows come gathered under "What now?", announced once (M10b: also once a
			// first gather that waited for the turn lands).
			const fresh = placement.heading !== undefined && (placement.host !== prev.placement.host || prev.placement.waiting === true);
			return { ...all, [conversation]: { placement, announce: workAnnouncement(prev.placement, placement) ?? prev.announce, gathered: fresh ? (prev.gathered ?? 0) + 1 : prev.gathered } };
		});
	}, [sessions, chats, state, conversation, host?.status, pastChat]);

	// M10b: every conversation's items, for the list's counts and the modal's "others need you"; computed here, in the
	// renderer, from the window's own sessions and state. An answered row leaves the count until it asks again.
	const allWorkRef = useRef<Readonly<Record<string, readonly WorkItem[]>>>({});
	const allWork = useMemo(() => (allWorkRef.current = workByConversation(sessions, chats, state, allWorkRef.current)), [sessions, chats, state]);
	useEffect(() => setAnswered((all) => pruneAnswered(all, Object.values(allWork).flat())), [allWork]);
	const needs = useMemo(() => Object.fromEntries(Object.entries(allWork).map(([c, list]) => [c, needsCount(list, answered)])), [allWork, answered]);
	// The same items, as plans: so Plans and notes and the conversations' counts can't disagree.
	const needingPlans = useMemo(() => plansNeedingYou(allWork, answered, state), [allWork, answered, state]);
	// Which group cards are folded, by group: a card stays as it first was, or as the user left it, while Lokkit runs.
	const folds = useRef(new Map<string, boolean>());
	const [, setFolded] = useState(0);
	const markAnswered = (item: WorkItem) => setAnswered((all) => new Map(all).set(item.key, item.attention));

	// M10b: saved logs (thread:log), read again each time one comes into view: the selected ended conversation, and
	// the open worker when it isn't running.
	const modalThread = modal?.worker.kind === "planner" ? modal.worker.thread
		: modal ? state.builds.find((b) => modal.worker.kind === "build" && b.id === modal.worker.build)?.thread : undefined;
	const modalRunning = modalThread !== undefined && sessions.some((s) => s.id === modalThread && (isRunning(s.status) || s.status === "starting"));
	// L1: a planner that ended in this window keeps its panel, with its rows and draft; only a closed one needs its log.
	const modalPanel = modalRunning || (modal?.worker.kind === "planner" && sessions.some((s) => s.id === modalThread));
	const modalLog = modalThread !== undefined && !modalPanel ? modalThread : undefined;
	useEffect(() => {
		const ids = [pastConversation, modalLog].filter((id): id is string => id !== undefined);
		let live = true;
		for (const id of ids) {
			setLogs(({ [id]: _old, ...rest }) => rest);
			void window.lokkit.threadLog(id).then((events) => {
				if (!live) return;
				setLogs((all) => ({ ...all, [id]: events ? events.filter((e) => e.type !== "status" && e.type !== "conversation") : null }));
			});
		}
		return () => {
			live = false;
		};
	}, [pastConversation, modalLog]);

	// Project tabs: this page's tab state, sent once each time it changes, from this effect: never from a timer or a frame,
	// which a hidden page slows or stops.
	const [welcome, setWelcome] = useState(false);
	const carded = Object.keys(withCards({}, chats, state.fixes)).join();
	const report = useMemo(() => tabReport(sessions, needs, state.builds, welcome, settings !== undefined, state.orders, carded.split(","), state.groups), [sessions, needs, state.builds, welcome, settings !== undefined, state.orders, carded, state.groups]);
	const tabReported = useRef("");
	useEffect(() => {
		const said = JSON.stringify(report);
		if (said === tabReported.current) return;
		tabReported.current = said;
		window.lokkit.reportTab(report);
	}, [report]);

	// A waiting proposal goes to its planner with no click, once (ADR-0018).
	useEffect(() => {
		for (const build of state.builds) {
			if (build.status === "active" && build.planChange && !build.planChange.delivered && !build.planChange.error) void deliverPlanChange(build, false);
		}
	}, [state]);

	/** M10b: runs a worker's header or plan-change action, marked busy meanwhile: by Build id, or a planner's thread id (L29). */
	async function working(worker: string, what: "stop" | "end" | "discard" | "approve" | "dismiss" | "clear", run: () => Promise<unknown>) {
		setWorkerBusy((all) => ({ ...all, [worker]: what }));
		try {
			await run();
		} finally {
			setWorkerBusy(({ [worker]: _done, ...rest }) => rest);
		}
	}

	/** Runs a worker's Clear draft or Dismiss, keeping its refusal by worker until the next try. */
	const refusable = (worker: string, what: "clear" | "dismiss", run: () => Promise<string | undefined>) => working(worker, what, async () => {
		const refused = await run();
		setWorkerErrors(({ [worker]: _was, ...rest }) => (refused === undefined ? rest : { ...rest, [worker]: refused }));
	});

	/** Orders: a request's refusal in Lokkit's words, or nothing. */
	const refusalOf = async (request: Promise<{ ok: true } | { ok: false; error: string }>): Promise<string | undefined> => {
		const result = await request;
		return result.ok ? undefined : result.error;
	};
	/** Orders: Cancel order, at once and with no confirmation: a single order by its id, or a whole order for several by its group's. */
	const cancelOrder = (id: string): Promise<string | undefined> => refusalOf(window.lokkit.cancelOrder(id));
	/** Orders: Open conversation closes the worker window, selects that conversation, and resumes it if it isn't live. */
	const openConversation = (id: string) => {
		setModal(undefined);
		const session = current.current.sessions.find((s) => s.id === id);
		setActiveKey(session?.key ?? id);
		if (!session || !isRunning(session.status)) void resumeThread(id);
	};
	/** Orders: a row's order, as `workItems` matched it (work.ts). */
	const orderFor = (orders: readonly OrderView[], item: WorkItem): OrderView | undefined => (item.order ? orders.find((o) => o.id === item.order!.id) : undefined);
	// M10b: a row's buttons open its worker in the WorkerModal, on the tab asked for; nothing moves in the centre.
	const openWorker = (worker: ModalWorker, tab?: WorkerTab) => {
		const selected = workerTab(worker.kind, tab);
		setModal({ worker, tab: selected });
		// A fresh open of the review: no refusal to keep.
		if (worker.kind === "build" && selected === "review") void loadReview(worker.build);
	};
	const openWork = (item: WorkItem, tab?: WorkerTab): void => {
		// A piece opens its worker; one that has none yet can't be opened.
		if (item.kind === "piece") return item.worker ? openWork(item.worker, tab) : undefined;
		if (item.kind === "build") return openWorker({ kind: "build", build: item.build }, tab);
		if (item.kind === "planner") return item.session === null ? undefined : openWorker({ kind: "planner", thread: item.session }, tab);
		// A Build request opens its planner: on Plan for Read the plan.
		openWorker({ kind: "planner", thread: item.record.thread }, tab);
	};
	const openWorkerTab = (tab: WorkerTab) => {
		const open = current.current.modal;
		if (!open) return;
		setModal({ ...open, tab });
		if (open.worker.kind === "build" && tab === "review") void loadReview(open.worker.build);
	};
	/**
	 * M10b: a Reply goes to the worker's own session when it runs; a paused Build or a closed saved planner resumes
	 * with the text as its one first message (thread:resume with message). The conversation's agent gets nothing. On
	 * success the row reads answered; on failure the box keeps the text and shows the reason.
	 */
	const replyTo = async (item: WorkerItem, text: string): Promise<string | undefined> => {
		if (item.kind === "approve") return undefined;
		const id = item.kind === "planner" ? item.session : item.thread;
		if (id === null) return "Lokkit couldn't send your reply: the planner hasn't started yet.";
		const list = current.current.sessions;
		if (list.some((s) => s.id === id && isRunning(s.status))) {
			// L23: a planner that is asking gets the reply as its answer, in the user's own words, as the card's Other
			// does: a message would wait behind the question.
			if (item.kind === "planner" && item.state === "asking") {
				for (const card of item.questions) {
					if (!(await answer(id, card.id, Object.fromEntries(card.questions.map((q) => [q.question, text]))))) return "Lokkit couldn't send your reply: the planner isn't waiting for that answer any more. Send it again.";
				}
			} else {
				const sent = sentResult(await window.lokkit.send(id, text), "Lokkit couldn't send your reply: the session isn't running.");
				if (!sent.ok) return sent.error;
			}
		} else {
			const worker = item.kind === "planner" ? "the planner" : "the Build";
			// L29: one resume at a time, whether Resume or Reply asked for it.
			if (resumingNow.current.has(id) || ending.current.has(id)) return `Lokkit is still ${ending.current.has(id) ? "ending" : "resuming"} ${worker}. Send your reply again in a moment.`;
			resumingNow.current.add(id);
			setResuming((all) => ({ ...all, [id]: { busy: true } }));
			acceptChat(id);
			try {
				const result = await window.lokkit.resumeThread(id, text);
				if (!result.ok) {
					if (!list.some((s) => s.id === id)) dropChat(id);
					return `Lokkit couldn't resume ${worker}: ${result.error}`;
				}
				addSession(result.session, false, true);
			} finally {
				resumingNow.current.delete(id);
				setResuming(({ [id]: _done, ...rest }) => rest);
			}
		}
		markAnswered(item);
		setSaid("Reply sent");
		return undefined;
	};
	/** What a worker's own question needs, on its row and on its piece of the group's card. Its handlers read the latest state through refs and setters. */
	const asksOf = (item: WorkerItem): Omit<WorkAsksProps, "item"> => ({
		questionErrors: item.kind === "planner" && item.session ? questionErrors[item.session] : undefined,
		onOpen: openWork, onReply: replyTo,
		onApproveRevision: (buildId, planId) => {
			const build = current.current.state.builds.find((b) => b.id === buildId);
			return build ? approveRevision(build, planId) : undefined;
		},
		onDismiss: (buildId) => {
			const build = current.current.state.builds.find((b) => b.id === buildId);
			return build ? dismissPlanChange(build) : undefined;
		},
		onAnswer: (session, questionId, answers) => void answer(session, questionId, answers).then((ok) => ok && markAnswered(item)),
	});
	// Drawn once per change of what a row shows.
	const renderWork = useCallback((item: WorkerItem) => (
		<WorkRow item={item} answered={isAnsweredIn(item, answered)} connected={connected} models={state.models} approving={approving} buildCap={state.buildCap}
			approveError={item.kind === "approve" && approveError?.plan === item.plan ? approveError.text : undefined}
			{...asksOf(item)}
			onApprove={(planId, choice) => void approveBuild(planId, choice, false)}
			{...(orderFor(state.orders ?? [], item) ? { order: orderFor(state.orders ?? [], item)! } : {})} onCancelOrder={cancelOrder} onSwitchBranch={switchBack} onShowFiles={showFiles} onOpenConversation={openConversation} />
	), [connected, state.models, state.buildCap, state.orders, state.git, host?.id, approving, approveError, questionErrors, answered]);

	// The stored plan a "Plan saved" notice names, in its planner's chat. Its key folds or opens it as it stops or starts being the draft.
	const renderPlan = useCallback((planId: string, onSized: () => void) => {
		const plan = state.plans.find((p) => p.id === planId);
		if (!plan) return undefined;
		return (
			<PlanCard key={`${plan.id}:${plan.status === "draft"}`} plan={plan} builds={state.builds} agent={plan.buildRequest?.cli ?? state.threads.find((t) => t.id === plan.thread)?.cli}
				models={state.models} connected={connected} approving={approving} error={approveError?.plan === plan.id ? approveError.text : undefined} buildCap={state.buildCap} onSized={onSized}
				onApprove={(id, choice) => void approveBuild(id, choice, false)}
				onApproveRevision={(buildId, id) => {
					const build = current.current.state.builds.find((b) => b.id === buildId);
					if (build) void approveRevision(build, id);
				}} />
		);
	}, [state, connected, approving, approveError]);

	// Only the background until then, so a reopened project never flashes the open screen.
	if (project === undefined) return null;
	const agentSetup = {
		agents, logins, onSignIn: (cli: Cli) => void signIn(cli), onCancel: (cli: Cli) => void window.lokkit.cancelSignIn(cli), onCheckAgain: (cli: Cli) => void checkSignIn(cli),
		onCopy: (command: CommandName) => window.lokkit.copyCommand(command),
	};
	const settingsPage = settings && (
		<Settings section={settings.section} projects={saved?.error !== undefined && !saved.projects.length ? undefined : saved?.projects} error={saved?.error} projectKey={settings.project ?? saved?.selected ?? saved?.projects[0]?.key}
			app={appSettings} onSet={window.lokkit.setSetting} onLink={window.lokkit.openLink} project={window.lokkit} snippets={snippetsApi} snippetText={settings.snippet} signIn={settings.signIn} hold={settingsHold}
			onSection={(section) => leaving(() => showSection(section))}
			onProject={(key) => setSettings((now) => now && { section: now.section, project: key })} onClose={closeSettings}
			agents={{ ...agentSetup, onSignIn: withoutSending(agentSetup.onSignIn), onCheckAgain: withoutSending(agentSetup.onCheckAgain) }} />
	);
	if (!project) return <>{settingsPage}<OpenProject recents={recents ?? { projects: [] }} busy={opening} setup={agentSetup}
		alert={refusedFolder && refusedFolder.error === error ? { title: `Lokkit can't open “${refusedFolder.name}”`, text: refusedFolder.reason }
			: error !== undefined ? { text: error } : recents?.error !== undefined ? { text: recents.error } : undefined}
		onOpen={() => void openProject()} onOpenRecent={(key, conversation) => void openProject(conversation ?? key, () => window.lokkit.openRecent(key), conversation)}
		onLocate={(key) => void openProject(key, () => window.lokkit.locateProject(key))} onDrop={dropProject} onWelcome={setWelcome} /></>;

	const rows = threadRows(sessions, state, started.current, withCards(needs, chats, state.fixes));
	const activeRow = rows.find((row) => row.id === activeKey);
	const past = activeRow && !activeRow.live ? activeRow : undefined;
	// What the Usage panel counts one model's limits for: the conversation in view, or the new one's choice.
	const { cli: usedCli, model: usedModel } = activeRow ?? choice;
	const using: Using = { cli: usedCli, ...(usedModel !== undefined ? { model: state.models?.[usedCli]?.find((m) => m.id === usedModel) ?? { id: usedModel, label: usedModel } } : {}) };
	// A session's Build: a Build's own panel, in the WorkerModal.
	const buildOf = (thread: string | null | undefined) => (thread ? state.builds.find((b) => b.thread === thread) : undefined);
	// A Build panel's plan-change buttons; each resolves with the refusal its line shows.
	const planActions = (build: BuildView) => ({
		// M10b: in the WorkerModal, the revision is on Plan & tasks.
		onReadRevision: () => openWorker({ kind: "build", build: build.id }, "tasks"),
		onApproveRevision: (_build: string, planId: string) => approveRevision(build, planId),
		onDismissPlanChange: () => dismissPlanChange(build),
		onRedeliver: () => deliverPlanChange(build, true),
	});

	const hosted = conversation !== undefined ? work[conversation] : undefined;
	const homeWork = hosted && {
		placed: hosted.placement.placed, render: renderWork, ...(hosted.placement.held ? { held: hosted.placement.held } : {}), ...(hosted.announce ? { announce: hosted.announce } : {}),
		...(hosted.placement.heading !== undefined ? { heading: hosted.placement.heading } : {}), ...(hosted.gathered !== undefined ? { gathered: hosted.gathered } : {}),
	};

	// The cards of a conversation's open orders for several features, oldest first (GroupCard.md).
	const groupsOf = (id: string, key: string): ReactNode => {
		const own = (state.groups ?? []).filter((g) => g.conversationId === id);
		if (!own.length) return undefined;
		const pieces = (allWork[id] ?? []).filter((item) => item.kind === "piece");
		return (
			<div className="group-stack">
				{own.map((group, i) => {
					// Decided once, as it appears: only the newest starts open, and none in a low window. The user's pick stays.
					if (!folds.current.has(group.id)) folds.current.set(group.id, i < own.length - 1 || window.innerHeight <= FOLD_HEIGHT);
					return (
						<GroupCard key={group.id} group={group} items={pieces.filter((p) => p.group === group.id)} folded={folds.current.get(group.id)!}
							onFold={(folded) => {
								folds.current.set(group.id, folded);
								setFolded((n) => n + 1);
							}}
							onOpen={openWork} asks={asksOf} onAnswer={(piece, answer) => refusalOf(window.lokkit.answerPiece(group.id, piece, answer))}
							onRetry={(piece) => refusalOf(window.lokkit.retryGroup(group.id, piece))} onCancel={() => cancelOrder(group.id)}
							onGone={() => {
								const resume = document.querySelector<HTMLElement>(".centre > .panel:not([hidden]) :is(.past-bar, .chat-composer-ended) .button");
								if (resume) resume.focus();
								else fields.current.get(key)?.focus();
							}} />
					);
				})}
			</div>
		);
	};

	/** M10b: the other agent, when it's signed in: what "Switch to <other agent>" offers. */
	const otherAgent = (cli: Cli): { other?: { cli: Cli; label: string } } => {
		const other: Cli = cli === "claude" ? "codex" : "claude";
		return connected.includes(other) ? { other: { cli: other, label: CLI_LABELS[other] } } : {};
	};
	/** M10b: in the bare composer, the switch sets the picker to the other agent; the draft stays for Send. */
	const switchStartAgent = (cli: Cli) => {
		sendAfterSignIn.current = null;
		setPick({ cli });
		setStart({});
	};

	/** L29: a saved conversation or planner Resume can continue. */
	const resumableThread = (id: string): boolean => state.threads.some((t) => t.id === id && isResumable(t));
	/** L1: an ended session's Resume, in its Composer; none when nothing was sent, so nothing is saved. A planner's refusal shows once, under the WorkerModal's header. */
	const resumeFor = (session: SessionView, id: string): Pick<ComponentProps<typeof SessionPanel>, "resume"> => {
		if (!resumableThread(id)) return {};
		const error = resuming[id]?.error ?? session.error;
		return { resume: { busy: resuming[id]?.busy === true, ...(error && session.mode === "home" ? { error } : {}), onResume: () => void resumeThread(id) } };
	};

	// A session's panel: a conversation's in the centre, a worker's in the WorkerModal.
	const panelFor = (session: SessionView, active: boolean, inWindow = false) => {
		const row = rows.find((r) => r.id === session.key);
		const build = buildOf(session.id);
		const chat = session.id ? chats[session.id] : undefined;
		return (
			<SessionPanel key={session.key} session={session} label={row ? threadLabel(row) : ""} active={active} inWindow={inWindow}
				{...(row && session.mode === "home" ? { name: conversationName(row), ...(row.checkout ? { checkout: row.checkout } : {}) } : {})}
				onSwitch={(key, target) => void switchSession(key, target)}
				rows={chat?.rows ?? []} hidden={chat?.hidden} questionErrors={session.id ? questionErrors[session.id] : undefined}
				sendError={session.id ? sendErrors[session.id] : undefined} onEdited={edited}
				onSend={async (id, draft, paths) => {
					// M11b: the pills stay until the server has read them and taken the message.
					const ok = await sendMessage(id, draft, paths);
					if (ok) dropSent(session.key, paths);
					return ok;
				}} onStop={(id) => window.lokkit.stop(id)}
				{...(session.id ? { skills: skillsFor({ id: session.id }, session.cli), ...(unavailable[session.id] ? { unavailable: unavailable[session.id] } : {}) } : {})}
				objects={objects} actions={actionsFor(session.key, session.mode !== "home" || build !== undefined)}
				snippets={snippets} {...(session.id ? { commands: commandsFor(session.id, session.cli, session.mode !== "home" || build !== undefined) } : {})}
				{...(session.mode === "home" && build === undefined ? { onSaveSnippet: saveAsSnippet } : {})}
				onField={(handle) => (handle ? fields.current.set(session.key, handle) : fields.current.delete(session.key))}
				attachments={attachmentsFor(session.key)} drop={dropFor(session.key)}
				{...(session.id ? { mentions: mentionsFor(session.id) } : {})}
				onAnswer={(id, questionId, answers) => void answer(id, questionId, answers)} onEmail={answerEmail} onConnections={answerConnections} onOpenConnections={() => openSettings("connections")} onSignInServer={signInServer} onApproveSplit={approveSplit} onReplySplit={replySplit} onGit={answerGit}
				onSetModel={(key, model, effort) => void setModel(key, model, effort)}
				savedModels={state.models} connected={connected} missing={missing} {...(session.id && !build ? resumeFor(session, session.id) : {})} {...(state.defaults?.planner ? { plannerDefault: state.defaults.planner } : {})}
				proposalErrors={session.id ? proposalErrors[session.id] : undefined} onProposal={onProposal} offers={offerProps} merges={mergeProps} plans={renderPlan}
				onDismissProposal={(_key, _cardId) => session.id && settleCards(session.id)}
				build={build}
				login={logins[session.cli]} checking={checking} onSignIn={(cli) => void signIn(cli)} onCheckSignIn={(cli) => void checkSignIn(cli)}
				{...(build ? planActions(build) : {})} {...(homeWork && session.key === host?.key ? { work: homeWork } : {})} {...(session.mode === "home" && session.id ? { groups: groupsOf(session.id, session.key) } : {})}
				{...(session.mode === "home" ? { plansShown: plansOpen, onTogglePlans: () => setPlansOpen((open) => !open) } : {})} />
		);
	};

	// M10b: a conversation's name, for "· from <conversation>" and the bubble.
	const conversationTitle = (id: string | undefined): string | undefined => {
		if (id === undefined) return undefined;
		const record = state.threads.find((t) => t.id === id);
		if (record) return conversationName(record);
		const session = sessions.find((s) => s.id === id);
		const row = session && rows.find((r) => r.id === session.key);
		return row ? conversationName(row) : undefined;
	};
	/** The "…" pane's Agent row: name, version, model and effort, from the live session, else the saved thread. */
	const agentWords = (thread: string): string | undefined => {
		const session = sessions.find((s) => s.id === thread);
		const record = state.threads.find((t) => t.id === thread);
		const cli = session?.cli ?? record?.cli;
		if (!cli) return undefined;
		const model = session ? session.model : record?.model;
		const effort = session ? session.effort : record?.effort;
		const label = model === undefined ? undefined : (session?.models ?? state.models?.[cli])?.find((m) => m.id === model)?.label ?? model;
		return [`${CLI_LABELS[cli]}${session?.version ? ` ${session.version}` : ""}`, ...(label !== undefined ? [label] : []), ...(effort !== undefined ? [effort] : [])].join(" · ");
	};
	const detailsOf = (from: string | undefined, thread: string, rest: WorkerDetails, worker = thread): WorkerDetails => {
		const agent = agentWords(thread);
		const into = mergesInto(state.groups, worker);
		return { ...(from !== undefined ? { from } : {}), ...(agent !== undefined ? { agent } : {}), ...rest, ...(into !== undefined ? { mergesInto: into } : {}) };
	};

	const workerModal = modal && renderWorker(modal.worker, modal.tab);
	const openKey = workerModal?.key;
	const others: WaitingItem[] = workerModal ? othersNeedingYou(allWork, answered, openKey).map(({ conversation: c, item: needing }) => {
		const item = workerOf(needing);
		return {
			key: needing.key, conversation: conversationTitle(c) ?? "A conversation", state: workStateWords(needing),
			kind: !item ? (needing.kind === "piece" && needing.number === 0 ? "Feature" : "Piece") : item.kind === "build" ? "Build" : item.kind === "planner" ? "Planner" : "Build requested", title: !item ? needing.kind === "piece" ? needing.title : "" : item.kind === "planner" ? item.label : item.title,
		};
	}) : [];

	/** M10b: the open worker's header, "…", tabs and panel; undefined when it's gone. */
	function renderWorker(worker: ModalWorker, tab: WorkerTab): { key: string; kind: "planner" | "build"; state: string; attention: boolean; title: string; details: WorkerDetails; menu?: ReactNode; resume?: ReactNode; status?: ReactNode; error?: string; order?: OrderView; panel: ReactNode } | undefined {
		const flat = Object.values(allWork).flat().flatMap((i) => workerOf(i) ?? []);
		const orders = state.orders ?? [];
		if (worker.kind === "planner") {
			const thread = worker.thread;
			const session = sessions.find((s) => s.id === thread);
			const record = state.threads.find((t) => t.id === thread);
			const item = flat.find((i): i is Extract<WorkItem, { kind: "planner" }> => i.kind === "planner" && i.session === thread);
			const running = session !== undefined && session.status !== "exited" && session.status !== "error";
			const refused = workerErrors[thread] ?? resuming[thread]?.error ?? (running ? undefined : session?.error);
			// The plan the Plan tab shows: Approve, the approve error, Clear draft and the agent are all that plan's.
			const plan = shownPlan(state.plans, thread, worker.plan);
			// Its order: by the planner, or by its plan (the plan window), while no Build has it yet.
			const order = orders.findLast((o) => o.buildId === undefined && (o.planner === thread || (o.plan !== undefined && o.plan === plan?.id)));
			const panel = tab === "plan" ? (
				<PlannerPlan plan={plan} plans={state.plans} builds={state.builds} orders={state.orders}
					onShow={(id) => setModal((open) => (open?.worker.kind === "planner" && open.worker.thread === thread ? { ...open, worker: { ...open.worker, plan: id } } : open))}
					onRestore={async (id) => {
						const result = await window.lokkit.restorePlan(id);
						return result.ok ? undefined : result.error;
					}}
					onApprove={(planId, choice) => void approveBuild(planId, choice, false)}
					onApproveRevision={(buildId, planId) => {
						const build = state.builds.find((b) => b.id === buildId);
						if (build) void approveRevision(build, planId);
					}}
					approving={approving} approveError={approveError && approveError.plan === plan?.id ? approveError.text : undefined} buildCap={state.buildCap}
					agent={plan?.buildRequest?.cli ?? record?.cli} models={state.models} connected={connected} />
			) : tab === "notes" ? <PlannerNotes notes={state.notes} thread={thread} />
				: session ? panelFor(session, true, true) : <SavedLog events={logs[thread]} ended="This planner has ended." plans={renderPlan} thumbs={window.lokkit.thumb} />;
			return {
				menu: (
					<PlannerActions key={thread} running={running} resumable={resumableThread(thread)} blocked={session?.status === "switching"}
						{...(workerBusy[thread] === "end" || workerBusy[thread] === "clear" ? { busy: workerBusy[thread] } : resuming[thread]?.busy ? { busy: "resume" as const } : {})}
						{...(refused ? { error: refused } : {})}
						{...(tab === "plan" && plan?.status === "draft" ? { clear: () => void refusable(thread, "clear", async () => {
							const result = await window.lokkit.clearPlan(plan.id);
							return result.ok ? undefined : result.error;
						}) } : {})}
						onEnd={() => void endPlanner(thread)} onResume={() => void resumeThread(thread)} />
				),
				status: <PlannerEnded key={thread} running={running} />,
				...(refused ? { error: refused } : {}),
				...(order ? { order } : {}),
				key: item?.key ?? `planner-thread:${thread}`, kind: "planner", panel,
				state: item ? workStateWords(item) : session ? "Ended" : "Closed", attention: item ? needsYou(item) : false,
				title: item?.label ?? (record ? savedLabel(record) : "Planner"),
				details: detailsOf(conversationTitle(record?.startedBy ?? session?.startedBy), thread, { access: MODE_LIMITS.plan }),
			};
		}
		const build = state.builds.find((b) => b.id === worker.build);
		if (!build) return undefined;
		const session = sessions.find((s) => s.id === build.thread);
		const running = session !== undefined && (isRunning(session.status) || session.status === "starting");
		const key = `build:${build.id}`;
		const item = flat.find((i) => i.key === key);
		const title = state.plans.find((p) => p.id === build.plan)?.title ?? "Build";
		const r = reviews[build.id];
		const busy = workerBusy[build.id];
		const panel = tab === "tasks" ? (
			<BuildTasksTab build={build} planId={build.plan} plans={state.plans} builds={state.builds} orders={state.orders} working={session?.status === "working"}
				error={approveError && build.status === "active" && approveError.plan === build.planChange?.revision ? approveError.text : workerErrors[build.id]} busy={busy === "approve" || busy === "dismiss" ? busy : undefined}
				onApproveRevision={(_id, planId) => void working(build.id, "approve", () => approveRevision(build, planId))}
				onDismiss={() => void refusable(build.id, "dismiss", () => dismissPlanChange(build))} />
		) : tab === "review" ? (
			<BuildReview key={build.id} build={build} conversation={conversationTitle(build.conversation)} title={title} review={r?.review} loading={r?.loading ?? true} error={r?.error} notice={r?.notice} busy={r?.busy}
				onRefresh={() => void loadReview(build.id)} onMerge={(head) => void mergeBuild(build.id, head)} onRequestChanges={(note) => void requestChanges(build, note)}
				note={asks[build.id]?.note ?? ""} onNote={(note) => patchAsk(build.id, { note })} asking={asks[build.id]?.open ?? false} onAsk={(open) => patchAsk(build.id, { open })}
				{...(r?.askError ? { askError: r.askError } : {})}
				waiting={checkoutWait(state.checkout, { build: build.id })} onCancelMerge={() => void window.lokkit.cancelMergeWait(build.id)} offers={offerProps} />
		) : running ? panelFor(session, true, true) : <SavedLog events={logs[build.thread]} ended={buildEndedLine(build.status)} thumbs={window.lokkit.thumb} />;
		const resumingNowBusy = resuming[build.thread]?.busy === true;
		const refused = resuming[build.thread]?.error;
		return {
			key, kind: "build", panel, title,
			state: item ? workStateWords(item) : `${build.status === "merged" ? "Merged" : build.status === "discarded" ? "Discarded" : "Paused"} · ${build.done}/${build.total}`,
			attention: item ? needsYou(item) : false,
			details: detailsOf(conversationTitle(build.conversation), build.thread, { branch: build.branch, access: MODE_LIMITS.build }, build.id),
			menu: (
				<BuildActions build={{ status: build.status, live: running }} busy={resumingNowBusy ? "resume" : busy === "stop" || busy === "discard" ? busy : undefined}
					{...(refused ? { error: refused } : {})}
					{...(tab === "review" ? { refresh: { busy: r?.loading === true, onRefresh: () => void loadReview(build.id) } } : {})}
					onStop={() => session && void working(build.id, "stop", () => closeSession(session.key))}
					onDiscard={() => void working(build.id, "discard", () => discardBuild(build))} />
			),
			...(build.status === "active" && !running ? { resume: <BuildResume busy={resumingNowBusy} off={busy === "discard"} onResume={() => void resumeThread(build.thread)} /> } : {}),
			...(refused ? { error: refused } : {}),
			...(orders.some((o) => o.buildId === build.id) ? { order: orders.findLast((o) => o.buildId === build.id)! } : {}),
		};
	}

	// Every agent was checked and none is ready. One whose check couldn't run may be, so it doesn't count: Send finds out.
	const noAgent = CLIS.every((cli) => agents[cli] && !agents[cli].signedIn && !agents[cli].unknown);

	return (
		<UsageProvider connected={connected} turns={turns}>
		{settingUp && <Agents {...agentSetup} overProject onContinue={() => {
			setSettingUp(false);
			setFocusStart((n) => n + 1);
		}} />}
		{settingsPage}
		<div className="app" hidden={settingUp || settings !== undefined} data-threads={threadsOpen || undefined} data-plans={(plansOpen && !plansOverlay) || undefined}>
			{threadsOpen && (
				<div className="left">
					{state.git && <GitPane git={state.git} onRead={() => void window.lokkit.gitView()} onCheck={(asked) => void window.lokkit.gitFetch(asked)} onCancelCheck={() => void window.lokkit.gitCancel()} branches={window.lokkit.gitBranches} onSwitch={(target) => void goTo(target)} onCancelSwitch={() => void window.lokkit.cancelSwitchWait()} {...(state.checkout ? { checkout: state.checkout } : {})} work={{ ...gitWork, sync: { ...gitWork.sync, onAsk: askConversation, ...(asking ? { asking } : {}) } }} {...(gitWork.alert ?? switches.alert ? { alert: gitWork.alert ?? switches.alert } : {})} />}
					<ThreadList threads={rows} activeId={activeRow?.id} error={state.error} onSelect={setActiveKey} onNew={newConversation}
						onClose={(key) => void closeSession(key)} onRename={(id, title) => void renameThread(id, title)} />
					<UsagePanel using={using} />
				</div>
			)}
			{/* M11a: with the bare composer shown, the whole column takes a drop; a conversation's panel takes its own. */}
			<div className="centre" {...(!activeRow && project ? dropFor(START_KEY) : {})}>
				{error && <p className="error app-alert" role="alert">{error}</p>}
				{/* M10a: with nothing selected, the bare composer: the first message starts a conversation. */}
				{!activeRow && (
					<StartConversation choice={choice} models={state.models} connected={connected} missing={missing} checking={checking} busy={start.busy} error={start.error}
						draft={draft} onDraft={setDraft} onEdited={() => edited(START_KEY)} onChoice={setPick} onSend={(sent) => void startConversation(sent)} fieldRef={startField} noAgent={noAgent} onSetUp={openSetup}
						suggestions={state !== EMPTY_STATE && !state.error && rows.length === 0 && isSuggestion(draft) && !attached[START_KEY]?.length} onSuggest={(text) => startField.current?.fill(text)}
						{...(git.view && !git.hidden ? { git: git.view } : {})} gitBusy={git.busy} onGitCheck={() => void checkGit(true)} onGitHide={() => setGit((g) => ({ ...g, hidden: true }))}
						onOpenTop={() => void openProject(PICKING, () => window.lokkit.openTopFolder())} onCopy={agentSetup.onCopy}
						attachments={attachmentsFor(START_KEY)} mentions={mentionsFor()} skills={skillsFor({ cli: choice.cli }, choice.cli)}
						objects={objects} actions={actionsFor(START_KEY, false)} snippets={snippets} onSaveSnippet={saveAsSnippet}
						plansShown={plansOpen} onTogglePlans={() => setPlansOpen((open) => !open)}
						{...(start.signIn ? { signIn: <SignIn cli={start.signIn} login={logins[start.signIn]} onSignIn={(cli) => void signIn(cli)} onCheckSignIn={(cli) => void checkSignIn(cli)}
							{...otherAgent(start.signIn)} onSwitchAgent={switchStartAgent} /> } : {})} />
				)}
				<p className="visually-hidden" role="status">{said}</p>
				{/* M10b: the centre shows conversations only, live or ended; a worker's panel is the WorkerModal's Chat tab. */}
				{past && (
					<PastThreadPanel key={past.id} thread={past} label={conversationName(past)} busy={resuming[past.id]?.busy ?? false}
						groups={groupsOf(past.id, past.id)} merges={mergeProps}
						log={pastLog} {...(homeWork ? { work: homeWork } : {})} offers={offerProps} thumbs={window.lokkit.thumb} plans={renderPlan}
						plansShown={plansOpen} onTogglePlans={() => setPlansOpen((open) => !open)}
						error={resuming[past.id]?.error} onResume={(id) => void resumeThread(id)} />
				)}
				{sessions.filter((session) => session.mode === "home").map((session) => panelFor(session, session.key === activeKey))}
			</div>
			<WorkerModal open={workerModal !== undefined} kind={workerModal?.kind ?? "planner"} state={workerModal?.state ?? ""} attention={workerModal?.attention ?? false} title={workerModal?.title ?? ""}
				tab={modal?.tab ?? "chat"} others={others} details={workerModal?.details ?? {}} menu={workerModal?.menu} resume={workerModal?.resume} status={workerModal?.status}
				{...(workerModal?.error ? { error: workerModal.error } : {})}
				{...(workerModal?.order ? { order: { order: workerModal.order, onCancel: cancelOrder, onSwitch: switchBack, onShowFiles: showFiles, onOpen: openConversation } } : {})}
				onTab={openWorkerTab} onClose={() => setModal(undefined)}>
				{workerModal?.panel}
			</WorkerModal>
			{plansOpen && (
				// M10b: the read-only library. A plan opens its planner's Plan tab; "Open its Build" opens the Build; no Approve here.
				<PlansPane state={state} needing={needingPlans} {...(conversation !== undefined ? { conversation } : {})} overlay={plansOverlay} onClose={() => setPlansOpen(false)}
					onOpenPlan={(planId) => {
						const plan = state.plans.find((p) => p.id === planId);
						if (plan) openWorker({ kind: "planner", thread: plan.thread, plan: plan.id }, "plan");
					}}
					onOpenBuild={(buildId) => openWorker({ kind: "build", build: buildId })}
					onInitDocs={() => void initDocs()} docsBusy={docs.busy} docsError={docs.error} docsNotice={docs.notice}
					docsWaiting={checkoutWait(state.checkout, { docs: true })} onCancelSetup={() => void window.lokkit.cancelDocsWait()} />
			)}
		</div>
		{/* The files a switch of branch left for the commit, then the work it would leave: two dialogs, each with its own focus. */}
		{switches.ask && <SwitchDialog key={"files" in switches.ask.ask ? "files" : "work"} {...switches.ask} />}
		{gitWork.ask && <SwitchDialog {...gitWork.ask} />}
		</UsageProvider>
	);
}

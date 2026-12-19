import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import type { AgentStatus, BuildView, ChatEvent, ChatRow, Cli, Mode, ModelOption, ProjectStateView } from "../main/policy.ts";
import { chatFrom } from "./chat.ts";
import type { ProposalAction } from "../main/proposals.ts";
import { Composer, Transcript, type TranscriptWork } from "./Chat.tsx";
import { buildState, CHECKOUT_LABELS, CLI_LABELS, MODE_LABELS, MODE_LIMITS, plain, planChangeLine, setupWarning } from "./labels.ts";

/** A tab's state: the agent's own (idle, working, waiting) while it runs, else Lokkit's. */
export type SessionStatus = "starting" | "idle" | "working" | "waiting" | "exited" | "switching" | "error";

/** The session's agent is running: its own state, not Lokkit's. */
export const isRunning = (status: SessionStatus): boolean => status === "idle" || status === "working" || status === "waiting";

/** M9a: a Home tab whose agent is starting or running: the one the list pins first, and the window doesn't start again. */
export const homeAlive = (session: Pick<SessionView, "mode" | "status">): boolean => session.mode === "home" && session.status !== "exited" && session.status !== "error";

/** M10a: an agent and, optionally, a model and an effort from that agent's list. */
export type AgentChoice = { cli: Cli; model?: string; effort?: string };

/** M10b: the conversation header's toggle for the library, a native button with its words and aria-pressed. */
export function PlansToggle({ shown, onToggle }: { shown: boolean; onToggle(): void }) {
	return (
		<button type="button" className="panel-toggle" aria-pressed={shown} onClick={onToggle}>
			{shown ? "Hide plans and notes" : "Show plans and notes"}
		</button>
	);
}

/** M10a: the bare composer's help line. */
export const START_HELP = "Starts on the project's default. Nothing is created until you send.";

/**
 * The centre's empty view (M10a, SessionPanel.md "StartConversation"): a title, the composer with its picker,
 * and a help line. Nothing starts until Send; the window keeps the draft, so a refusal leaves it in the field
 * with the reason under it. `signIn` is today's sign-in panel, shown when the picked agent is signed out.
 */
export function StartConversation({ choice, models, connected, busy = false, error, draft, onDraft, onChoice, onSend, signIn, textareaRef, plansShown, onTogglePlans }: {
	choice: AgentChoice; models: ProjectStateView["models"]; connected: readonly Cli[]; busy?: boolean; error?: string;
	draft: string; onDraft(text: string): void; onChoice(choice: AgentChoice): void; onSend(text: string): void;
	signIn?: ReactNode; textareaRef?: Ref<HTMLTextAreaElement>;
	/** M10b: the library's show/hide toggle. */
	plansShown?: boolean; onTogglePlans?(): void;
}) {
	return (
		<section className="start-conversation" aria-labelledby="start-conversation-title">
			{onTogglePlans && <div className="start-conversation-bar"><PlansToggle shown={plansShown ?? false} onToggle={onTogglePlans} /></div>}
			<h2 className="start-conversation-title" id="start-conversation-title">What are we working on?</h2>
			<Composer agent="a new conversation" placeholder="Describe the work, or say “plan …”" status={busy ? "starting" : "idle"} busy={busy}
				error={error} value={draft} onChange={onDraft} onSend={onSend} onStop={() => {}} textareaRef={textareaRef}
				picker={<AgentPicker {...choice} models={models} connected={connected} disabled={busy} reason="The conversation is starting." onChange={onChoice} />} />
			<p className="start-conversation-help">{START_HELP}</p>
			{signIn}
		</section>
	);
}

export interface SessionView {
	/** Stable key for this tab, known before main assigns the session id. */
	key: string;
	id: string | null;
	cli: Cli;
	mode: Mode;
	status: SessionStatus;
	exitCode?: number | null;
	error?: string;
	notice?: string;
	/** When the notice was set, so the same text set again shows again. */
	noticeAt?: number;
	version?: string | null;
	expectedVersion?: string;
	/** The CLI reported it isn't signed in, so nothing started: the error state offers its login. */
	signedOut?: boolean;
	/** The models the agent reported (M8b); undefined until it reports them. Agent-written: plain text. */
	models?: ModelOption[];
	/** The conversation's saved model and effort, as the server last answered; none is the agent's default. */
	model?: string;
	effort?: string;
	switchingTo?: string;
	/** M10a: a planner's conversation, the one that started it. */
	startedBy?: string;
}

interface PickerProps {
	models: ModelOption[] | undefined;
	model?: string;
	effort?: string;
	disabled: boolean;
	reason?: string;
	/** The selects' visible labels: "Model" and "Effort" in a session's header. */
	labels?: readonly [string, string];
	/**
	 * "Agent default" and "Model default" are choices too, first in each list (beside Approve Build);
	 * otherwise they only show while nothing is saved. A default comes back as undefined.
	 */
	defaults?: boolean;
	onChange(model: string | undefined, effort: string | undefined): void;
}

/**
 * The model and effort selects in a session's header (M8b, SessionPanel.md "SessionPicker"). Native
 * selects showing the saved choice: a refused change leaves them on it. Labels are agent-written and
 * render as text only (invariant 10).
 */
export function SessionPicker({ models, model, effort, disabled, reason, labels = ["Model", "Effort"], defaults = false, onChange }: PickerProps) {
	const chosen = models?.find((m) => m.id === model);
	const efforts = chosen?.efforts ?? [];
	const level = effort !== undefined && efforts.includes(effort) ? effort : undefined;
	const off = disabled || !models || models.length === 0;
	return (
		<>
			<label className="picker">
				<span className="picker-label">{labels[0]}</span>
				<select className="picker-select" value={chosen ? chosen.id : ""} disabled={off} title={disabled ? reason : undefined}
					onChange={(e) => {
						const next = models?.find((m) => m.id === e.target.value);
						if (next) onChange(next.id, level !== undefined && next.efforts.includes(level) ? level : undefined);
						else if (defaults && e.target.value === "") onChange(undefined, undefined);
					}}>
					{!models ? <option value="" disabled>Models…</option> : (defaults || !chosen) && <option value="" disabled={!defaults}>Agent default</option>}
					{models?.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
				</select>
			</label>
			{chosen && efforts.length > 0 && (
				<label className="picker">
					<span className="picker-label">{labels[1]}</span>
					<select className="picker-select" value={level ?? ""} disabled={off} title={disabled ? reason : undefined}
						onChange={(e) => (e.target.value ? onChange(chosen.id, e.target.value) : defaults && onChange(chosen.id, undefined))}>
						{(defaults || level === undefined) && <option value="" disabled={!defaults}>Model default</option>}
						{efforts.map((value) => <option key={value} value={value}>{value}</option>)}
					</select>
				</label>
			)}
		</>
	);
}

/**
 * M10a (SessionPanel.md "StartConversation"): the agent select, then SessionPicker for that agent's model and
 * effort, each with its agent's default first. An agent that isn't signed in still shows, marked so: Send leads
 * to its sign-in. A new agent drops the model, which belongs to the other agent's list.
 */
export function AgentPicker({ cli, model, effort, models, connected, disabled = false, reason, onChange }: AgentChoice & {
	models: ProjectStateView["models"]; connected: readonly Cli[]; disabled?: boolean; reason?: string; onChange(choice: AgentChoice): void;
}) {
	return (
		<>
			<label className="picker">
				<span className="picker-label">Agent</span>
				<select className="picker-select" value={cli} disabled={disabled} title={disabled ? reason : undefined}
					onChange={(e) => onChange({ cli: e.target.value === "codex" ? "codex" : "claude" })}>
					{(["claude", "codex"] as const).map((c) => (
						<option key={c} value={c}>{connected.includes(c) ? CLI_LABELS[c] : `${CLI_LABELS[c]} (not signed in)`}</option>
					))}
				</select>
			</label>
			<SessionPicker models={models?.[cli]} model={model} effort={effort} disabled={disabled} reason={reason} defaults
				onChange={(m, e) => onChange({ cli, ...(m !== undefined ? { model: m, ...(e !== undefined ? { effort: e } : {}) } : {}) })} />
		</>
	);
}

/** A CLI's login in this window: its lines, and how it ended. */
export interface LoginView {
	busy: boolean;
	/** The login's output, cleaned in main: plain text, URLs not links. */
	lines: string[];
	error?: string;
	/** The login couldn't start here: the command to run in Terminal. */
	terminal?: string;
}

/**
 * The signed-out state: "Not signed in to <agent>." and Sign in…, or the Terminal command and Check again. M10b: with
 * `other` (the other agent, signed in), "Switch to <other agent>" too; it isn't shown when that agent is signed out as
 * well. Lokkit never handles credentials: the agent's own login does (invariant 6). Text only (invariant 10).
 */
export function SignIn({ cli, login, onSignIn, onCheckSignIn, other, onSwitchAgent }: {
	cli: Cli; login?: LoginView; onSignIn(cli: Cli): void; onCheckSignIn(cli: Cli): void;
	other?: { cli: Cli; label: string }; onSwitchAgent?(cli: Cli): void;
}) {
	const busy = login?.busy ?? false;
	const switchTo = other && onSwitchAgent && (
		<button type="button" className="button" disabled={busy} onClick={() => onSwitchAgent(other.cli)}>{`Switch to ${other.label}`}</button>
	);
	return (
		<div className="panel-signin">
			<p className="panel-signin-title">{`Not signed in to ${CLI_LABELS[cli]}.`}</p>
			{login?.terminal ? (
				<>
					<p>Run this in Terminal, then check again: <code>{login.terminal}</code></p>
					<p>
						<button type="button" className="button" disabled={busy} aria-busy={busy} onClick={() => onCheckSignIn(cli)}>{busy ? "Checking…" : "Check again"}</button>
						{switchTo}
					</p>
				</>
			) : (
				<p>
					<button type="button" className="button" disabled={busy} aria-busy={busy} onClick={() => onSignIn(cli)}>{busy ? "Waiting for sign-in…" : "Sign in…"}</button>
					{switchTo}
				</p>
			)}
			{login && login.lines.length > 0 && (
				<div className="panel-signin-lines">
					{login.lines.map((line, i) => <p key={i} className="chat-row chat-notice">{line}</p>)}
				</div>
			)}
			{login?.error && <p className="error" role="alert">{login.error}</p>}
		</div>
	);
}

/** What the Transcript and Composer show for a tab's state. */
function agentStatus(status: SessionStatus): AgentStatus {
	switch (status) {
		case "starting":
		case "switching": return "starting";
		case "exited": return "ended";
		default: return status;
	}
}

/** Error text with a break after each "/", so a long path wraps there rather than mid-word. React text only (invariant 10). */
function PathText({ text }: { text: string }) {
	const parts = text.split("/");
	return <>{parts.map((part, i) => <Fragment key={i}>{part}{i < parts.length - 1 && <>/<wbr /></>}</Fragment>)}</>;
}

/** What a panel shows of its thread's Build. */
export type PanelBuild = Pick<BuildView, "id" | "done" | "total" | "ready" | "needsUser" | "pendingChange" | "planChange" | "setup" | "status">;

/**
 * What a Build panel can do about a waiting plan change. Each but Read returns the refusal to show,
 * or undefined once it's done.
 */
export interface PlanChangeActions {
	/** Opens the Plans pane on the planner's revision. */
	onReadRevision?(planId: string): void;
	onApproveRevision?(buildId: string, planId: string): Promise<string | undefined>;
	onDismissPlanChange?(buildId: string): Promise<string | undefined>;
	/** Opens the planner with the change again, after Lokkit couldn't. */
	onRedeliver?(buildId: string): Promise<string | undefined>;
}

const BUSY = { approve: "Approving…", dismiss: "Dismissing…", redeliver: "Sending…" } as const;

/** A waiting plan change's line where "Needs you" goes, and its buttons. The reason and error are plain text (invariant 10). */
function PlanChangeLines({ build, actions }: { build: PanelBuild & { planChange: NonNullable<PanelBuild["planChange"]> }; actions: PlanChangeActions }) {
	const [busy, setBusy] = useState<keyof typeof BUSY>();
	const [error, setError] = useState<string>();
	const line = planChangeLine(build.planChange);
	const revision = build.planChange.revision;
	const run = async (kind: keyof typeof BUSY, action: (() => Promise<string | undefined>) | undefined) => {
		if (!action || busy) return;
		setBusy(kind);
		setError(undefined);
		try {
			setError(await action());
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setBusy(undefined);
		}
	};
	const button = (kind: keyof typeof BUSY, label: string, action: (() => Promise<string | undefined>) | undefined) => action && (
		<button type="button" className="button button-small" disabled={busy !== undefined} aria-busy={busy === kind || undefined} onClick={() => void run(kind, action)}>
			{busy === kind ? BUSY[kind] : label}
		</button>
	);
	const { onReadRevision, onApproveRevision, onDismissPlanChange, onRedeliver } = actions;
	return (
		<div className="panel-warning panel-lines">
			<span className="panel-line" role="status">{line.text}</span>
			<span className="panel-line-actions">
				{line.kind === "revision" && revision && onReadRevision && (
					<button type="button" className="button button-small" disabled={busy !== undefined} onClick={() => onReadRevision(revision)}>Read revision</button>
				)}
				{line.kind === "revision" && revision && button("approve", "Approve revision…", onApproveRevision && (() => onApproveRevision(build.id, revision)))}
				{line.kind === "failed" && button("redeliver", "Send to planner again", onRedeliver && (() => onRedeliver(build.id)))}
				{button("dismiss", "Dismiss proposal", onDismissPlanChange && (() => onDismissPlanChange(build.id)))}
			</span>
			{error && <p className="error panel-line-error" role="alert">{plain(error)}</p>}
		</div>
	);
}

/** The lines under a Build panel's header: a plan change, the agent's question, and a setup command that failed. Agent text is plain text (invariant 10). */
function BuildLines({ build, actions }: { build: PanelBuild; actions: PlanChangeActions }) {
	const setup = setupWarning(build.setup);
	const { planChange } = build;
	return (
		<>
			{build.status === "active" && planChange && <PlanChangeLines build={{ ...build, planChange }} actions={actions} />}
			{build.status === "active" && build.needsUser && <div className="panel-warning" role="status">Needs you: {plain(build.needsUser.reason)}</div>}
			{build.status === "active" && setup && <div className="panel-warning" role="status">{setup}</div>}
		</>
	);
}

interface Props extends PlanChangeActions {
	session: SessionView;
	/** M10b: a conversation's header toggle for the library. */
	plansShown?: boolean;
	onTogglePlans?(): void;
	/** The thread's title or default label: the panel's accessible name. */
	label: string;
	active: boolean;
	/** The session's chat rows, kept while the panel is hidden. */
	rows: readonly ChatRow[];
	/** How many older rows were dropped (chat.ts MAX_ROWS). */
	hidden?: number;
	/** Why an answer was refused, by question id. */
	questionErrors?: Readonly<Record<string, string>>;
	/** Why the last message wasn't sent. */
	sendError?: string;
	onSend(id: string, text: string): void;
	/** Stops the agent's current turn. */
	onStop(id: string): void;
	onAnswer(id: string, questionId: string, answers: Record<string, string>): void;
	/** Opens the Switch… native menu for this session (M8b). */
	onSwitchMenu?(key: string): void;
	/** Changes the session's model and effort from its next turn (M8b). */
	onSetModel?(key: string, model: string, effort: string | undefined): void;
	/** M8c: both agents' saved model lists, for proposal cards' labels. */
	savedModels?: ProjectStateView["models"];
	/** M9a: the agents signed in, and the project's planner default, for Home's PlanHandoff card. */
	connected?: readonly Cli[];
	plannerDefault?: { cli: Cli; model?: string; effort?: string };
	/** The server's refusal of a card's last click, by card id. */
	proposalErrors?: Readonly<Record<string, string>>;
	/** A click on a proposal card's action, already checked by proposalAction. Without it, cards are records. */
	onProposal?(key: string, cardId: string, action: ProposalAction): Promise<void>;
	onDismissProposal?(key: string, cardId: string): void;
	/** A Build session's Build. */
	build?: PanelBuild;
	/** Stop Build: ends the session, by its key. The Build stays, paused. */
	onStopBuild?(key: string): void;
	onReview?(buildId: string): void;
	/** This CLI's login in this window, if one ran. */
	login?: LoginView;
	onSignIn(cli: Cli): void;
	onCheckSignIn(cli: Cli): void;
	/** M9b: Home's work rows; drawn only in a Home session's transcript. */
	work?: TranscriptWork;
	/** M10a: a conversation's name, first in its header (plain text, at most 60 characters). */
	name?: string;
	/** M10a: a conversation that holds or waits for the project's checkout: the chip after the limits. */
	checkout?: "holds" | "waits";
	/** M10a: the composer's picker chose another agent: today's switch. */
	onSwitch?(key: string, target: AgentChoice): void;
}

/** M10a: a conversation's name in its header, one line of at most 60 characters. */
export function headerName(name: string): string {
	const text = plain(name);
	return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

export function SessionPanel({
	session, label: name, active, rows, hidden, questionErrors, sendError, onSend, onStop, onAnswer, onSwitchMenu, onSetModel, build, onStopBuild, onReview,
	savedModels, connected, plannerDefault, proposalErrors, onProposal, onDismissProposal,
	login, onSignIn, onCheckSignIn, work, name: title, checkout, onSwitch, plansShown, onTogglePlans, ...planActions
}: Props) {
	const composer = useRef<HTMLTextAreaElement>(null);
	const label = CLI_LABELS[session.cli];
	// M10a: a conversation's header and composer; a planner's and a Build's stay as they were (their panel is M10b's).
	const conversation = session.mode === "home" && !build;
	// A refused switch's reason, or a saved plan's title, shows in the status until the next message (spec).
	const [noticeShown, setNoticeShown] = useState(false);
	useEffect(() => setNoticeShown(Boolean(session.notice)), [session.notice, session.noticeAt]);

	// Activating a panel puts the cursor in its Composer (spec). F6 and ⇧F6 are menu accelerators, so they still leave it.
	useEffect(() => {
		if (active) composer.current?.focus();
	}, [active]);

	const running = isRunning(session.status);
	const switching = session.status === "switching";
	const status = running && noticeShown && session.notice
		? session.notice
		: session.signedOut && session.status === "error"
			? (login?.busy ? "waiting for sign-in…" : "not signed in")
		: build
			// A Build restarts for a plan change; one whose session ended is paused, not over.
			? {
				starting: "starting…",
				idle: build.status === "active" && build.planChange ? "plan change" : build.ready ? "Ready to review" : "",
				working: "working…", waiting: "waiting for you", exited: "paused", switching: "restarting…", error: "failed",
			}[session.status]
			: { starting: "starting…", idle: "", working: "working…", waiting: "waiting for you", exited: "ended", switching: `switching to ${session.switchingTo ?? "another agent"}…`, error: "failed" }[session.status];
	const starting = !session.id || session.status === "starting" || switching;
	const warn = session.expectedVersion !== undefined && session.version !== session.expectedVersion;
	const chatStatus = agentStatus(session.status);
	const { id } = session;
	// A Build's model and effort were chosen at approval: header text, never a select (SessionPicker spec).
	const buildChoice = build && session.model !== undefined
		? [session.models?.find((m) => m.id === session.model)?.label ?? session.model, ...(session.effort !== undefined ? [session.effort] : [])].map((part) => ` · ${part}`).join("")
		: "";

	return (
		<main className="panel" data-mode={session.mode} id={`panel-${session.key}`} hidden={!active} aria-label={name}>
			<div className="panel-header">
				{/* Only the limits shrink; the CLI and mode never do, and the progress, state and buttons wrap to a second line when they don't fit (row 51, MF11). */}
				<span className="panel-what">
					{conversation ? (
						<span className="panel-who">{title !== undefined && `${headerName(title)} · `}{label}{session.version ? ` ${session.version}` : ""}</span>
					) : (
						<span className="panel-who">{label}{session.version ? ` ${session.version}` : ""} · <span className="mode-word">{MODE_LABELS[session.mode]}</span></span>
					)}
					<span className="panel-limits">{` · ${MODE_LIMITS[session.mode]}`}</span>
				</span>
				<span className="panel-state">
					{buildChoice && <span className="panel-choice">{buildChoice}</span>}
					{build && <span className="panel-progress">{` · ${build.done}/${build.total}`}</span>}
					<span className="panel-status" aria-live="polite">
						{status && ` · ${status}`}
						{conversation && checkout && <> · <span className="panel-checkout">{CHECKOUT_LABELS[checkout]}</span></>}
					</span>
					{conversation && onTogglePlans && <PlansToggle shown={plansShown ?? false} onToggle={onTogglePlans} />}
					{build && onReview && <button type="button" className="button button-small" disabled={starting} onClick={() => onReview(build.id)}>Review</button>}
					{build && onStopBuild && (
						// Once the session has ended, the Build is already paused: closing it shows Resume.
						<button type="button" className="button button-small" disabled={starting} onClick={() => onStopBuild(session.key)}>
							{session.status === "exited" || session.status === "error" ? "Close" : "Stop Build"}
						</button>
					)}
					{!build && !conversation && onSetModel && session.status !== "error" && session.status !== "exited" && (
						<SessionPicker models={session.models} model={session.model} effort={session.effort}
							disabled={session.status !== "idle"} reason={session.status === "working" || session.status === "waiting" ? "Wait for the turn to end." : "Wait for the session to start."}
							onChange={(model, effort) => model !== undefined && onSetModel(session.key, model, effort)} />
					)}
					{/* M8b: last in the group. A native menu of the valid targets; enabled only while the session is idle. */}
					{!build && !conversation && session.mode !== "build" && onSwitchMenu && session.status !== "error" && session.status !== "exited" && (
						<button type="button" className="button button-small" aria-haspopup="menu"
							disabled={session.status !== "idle"} aria-busy={switching && session.switchingTo !== undefined} onClick={() => onSwitchMenu(session.key)}>
							{switching && session.switchingTo ? "Switching…" : "Switch…"}
						</button>
					)}
				</span>
			</div>
			{warn && (
				<div className="panel-warning" role="status">
					{session.version
						? `${label} ${session.version} differs from the last verified ${session.expectedVersion}. Run the live-session checklist before relying on its limits.`
						: `Lokkit couldn't read the ${label} version (last verified ${session.expectedVersion}). Run the live-session checklist before relying on its limits.`}
				</div>
			)}
			{build && <BuildLines build={build} actions={planActions} />}
			{session.status === "error" && <p className="panel-error" role="alert">{session.error && <PathText text={session.error} />}</p>}
			{session.status === "error" && session.signedOut && <SignIn cli={session.cli} login={login} onSignIn={onSignIn} onCheckSignIn={onCheckSignIn} />}
			{session.status !== "error" && (
				<>
					<Transcript rows={rows} hidden={hidden} mode={session.mode} status={chatStatus} questionErrors={questionErrors}
						onAnswer={(questionId, answers) => id && onAnswer(id, questionId, answers)}
						cards={!build && onProposal && onDismissProposal ? {
							cli: session.cli, lists: { ...savedModels, ...(session.models ? { [session.cli]: session.models } : {}) },
							...(connected ? { connected } : {}), ...(plannerDefault ? { plannerDefault } : {}),
							...(proposalErrors ? { errors: proposalErrors } : {}),
							onAction: (cardId, action) => onProposal(session.key, cardId, action), onDismiss: (cardId) => onDismissProposal(session.key, cardId),
						} : undefined} {...(session.mode === "home" && work ? { work } : {})} />
					<Composer agent={label} status={chatStatus} error={sendError} textareaRef={composer}
						{...(conversation ? {
							placeholder: "Write to this conversation, or say “plan …”",
							// Only an idle conversation switches agents or sets its model and effort (Composer and picker spec).
							...(session.status !== "exited" ? {
								picker: <AgentPicker cli={session.cli} model={session.model} effort={session.effort}
									models={{ ...savedModels, ...(session.models ? { [session.cli]: session.models } : {}) }} connected={connected ?? []}
									disabled={session.status !== "idle"} reason={session.status === "working" || session.status === "waiting" ? "Wait for the turn to end." : "Wait for the session to start."}
									onChange={(choice) => {
										if (session.status !== "idle") return;
										if (choice.cli !== session.cli) onSwitch?.(session.key, choice);
										else if (choice.model !== undefined) onSetModel?.(session.key, choice.model, choice.effort);
									}} />,
							} : {}),
						} : {})}
						onSend={(text) => {
							setNoticeShown(false);
							if (id) onSend(id, text);
						}}
						onStop={() => id && onStop(id)} />
				</>
			)}
		</main>
	);
}

export interface PastThread {
	id: string;
	cli: Cli;
	mode: Mode;
	title?: string;
	lastActiveAt: string;
	resumable: boolean;
	planCount: number;
	noteCount: number;
}

interface PastProps extends PlanChangeActions {
	thread: PastThread;
	/** The thread's title or default label. */
	label: string;
	busy: boolean;
	error?: string;
	onResume(id: string): void;
	/** A Build thread's Build: paused while it's active, else merged or discarded. */
	build?: PanelBuild;
	onReview?(buildId: string): void;
	onDiscard?(buildId: string): void;
	/** M10b: an ended conversation's saved log (thread:log): undefined while it loads, null when Lokkit has none. */
	log?: readonly ChatEvent[] | null;
	/** M10b: its workers' live rows, placed in its transcript as in a live conversation. */
	work?: TranscriptWork;
	plansShown?: boolean;
	onTogglePlans?(): void;
}

/**
 * M10b: an ended conversation in the centre: its header, its saved transcript read-only with its workers' live rows,
 * and a bar at the end: "This conversation has ended." with Resume.
 */
function PastConversation({ thread, label: name, busy, error, onResume, log, work, plansShown, onTogglePlans }: PastProps) {
	const chat = useMemo(() => (log ? chatFrom(log as ChatEvent[]) : undefined), [log]);
	return (
		<main className="panel" data-mode="home" aria-label={name}>
			<div className="panel-header">
				<span className="panel-what"><span className="panel-who">{name}</span></span>
				<span className="panel-state">
					<span className="panel-status" aria-live="polite"> · {busy ? "resuming…" : "ended"}</span>
					{onTogglePlans && <PlansToggle shown={plansShown ?? false} onToggle={onTogglePlans} />}
				</span>
			</div>
			{chat ? (
				<Transcript rows={chat.rows} hidden={chat.hidden} mode="home" status="ended" onAnswer={() => {}} {...(work ? { work } : {})} />
			) : (
				<p className="muted past-message">{log === null ? "Lokkit has no saved record of this conversation." : "Loading the conversation…"}</p>
			)}
			<div className="past-bar">
				<p className="muted">This conversation has ended.</p>
				{thread.resumable && (
					<button type="button" className="button button-small" disabled={busy} aria-busy={busy} onClick={() => onResume(thread.id)}>
						{busy ? "Resuming…" : "Resume"}
					</button>
				)}
				{error && <p className="error" role="alert"><PathText text={error} /></p>}
			</div>
		</main>
	);
}

/** The centre for a selected thread that isn't running: what it was, and Resume. A paused Build also offers Review and Discard. */
export function PastThreadPanel(props: PastProps) {
	if (props.thread.mode === "home") return <PastConversation {...props} />;
	const { thread, label: name, busy, error, onResume, build, onReview, onDiscard, log: _log, work: _work, plansShown: _shown, onTogglePlans: _toggle, ...planActions } = props;
	const counts = [thread.planCount && `${thread.planCount} plan${thread.planCount === 1 ? "" : "s"}`, thread.noteCount && `${thread.noteCount} note${thread.noteCount === 1 ? "" : "s"}`]
		.filter(Boolean).join(" · ");
	return (
		<main className="panel" data-mode={thread.mode} aria-label={name}>
			<div className="panel-header">
				<span className="panel-what">
					<span className="panel-who">{CLI_LABELS[thread.cli]} · <span className="mode-word">{MODE_LABELS[thread.mode]}</span></span>
					<span className="panel-limits">{` · ${MODE_LIMITS[thread.mode]}`}</span>
				</span>
				<span className="panel-state">
					{build && <span className="panel-progress">{` · ${build.done}/${build.total}`}</span>}
					<span className="panel-status" aria-live="polite"> · {busy ? "resuming…" : build ? buildState(build, false) : "ended"}</span>
				</span>
			</div>
			{build && <BuildLines build={build} actions={planActions} />}
			<div className="past">
				<p className="past-title">{name}</p>
				{counts && <p className="muted">{counts}</p>}
				{build ? (
					build.status === "active" ? (
						<>
							{build.pendingChange && <p className="muted">You asked for changes. Resume the Build so its agent can make them.</p>}
							<p className="past-actions">
								{/* A Build resumes even with no conversation to continue: its agent reads where it stands. */}
								<button type="button" className="button" disabled={busy} aria-busy={busy} onClick={() => onResume(thread.id)}>
									{busy ? "Resuming…" : "Resume"}
								</button>
								{onReview && <button type="button" className="button" disabled={busy} onClick={() => onReview(build.id)}>Review</button>}
								{onDiscard && <button type="button" className="button" disabled={busy} onClick={() => onDiscard(build.id)}>Discard Build</button>}
							</p>
						</>
					) : (
						<p className="muted">{build.status === "merged" ? "This Build was merged. Its plans and notes are still here." : "This Build was discarded. Its plans and notes are still here."}</p>
					)
				) : thread.resumable ? (
					<p>
						<button type="button" className="button" disabled={busy} aria-busy={busy} onClick={() => onResume(thread.id)}>
							{busy ? "Resuming…" : "Resume"}
						</button>
					</p>
				) : (
					<p className="muted">
						{thread.cli === "codex"
							? "This Codex thread can't be resumed. Its plans and notes are still here."
							: "This thread can't be resumed. Its plans and notes are still here."}
					</p>
				)}
				{error && <p className="error" role="alert"><PathText text={error} /></p>}
			</div>
		</main>
	);
}

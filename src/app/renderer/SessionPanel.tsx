import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { AgentStatus, BuildView, ChatRow, Cli, Mode, ModelOption, ProjectStateView } from "../main/policy.ts";
import type { ProposalAction } from "../main/proposals.ts";
import { Composer, Transcript, type TranscriptWork } from "./Chat.tsx";
import { buildState, CLI_LABELS, MODE_LABELS, MODE_LIMITS, plain, planChangeLine, setupWarning } from "./labels.ts";

/** A tab's state: the agent's own (idle, working, waiting) while it runs, else Lokkit's. */
export type SessionStatus = "starting" | "idle" | "working" | "waiting" | "exited" | "switching" | "error";

/** The session's agent is running: its own state, not Lokkit's. */
export const isRunning = (status: SessionStatus): boolean => status === "idle" || status === "working" || status === "waiting";

/** M9a: a Home tab whose agent is starting or running: the one the list pins first, and the window doesn't start again. */
export const homeAlive = (session: Pick<SessionView, "mode" | "status">): boolean => session.mode === "home" && session.status !== "exited" && session.status !== "error";

/**
 * The centre's empty state (M9a, SessionPanel.md "StartHome"): a title, then one button per agent. A
 * click starts Home with that agent; while a start is pending both are disabled and the pressed one
 * reads "Starting Home…". The start's refusal shows under the buttons.
 */
export function StartHome({ starting, error, onStart, work }: { starting?: Cli; error?: string; onStart(cli: Cli): void; work?: ReactNode }) {
	return (
		<section className="start-home" aria-labelledby="start-home-title">
			<h2 className="start-home-title" id="start-home-title">Start Home with</h2>
			<div className="start-home-actions">
				{(["claude", "codex"] as const).map((cli) => (
					<button key={cli} type="button" className="button" disabled={starting !== undefined} aria-busy={starting === cli || undefined} onClick={() => onStart(cli)}>
						{starting === cli ? "Starting Home…" : CLI_LABELS[cli]}
					</button>
				))}
			</div>
			{error && <p className="start-home-error" role="alert">{error}</p>}
			{/* M9b: the project's open work, as Home's rows; none, no heading. */}
			{work && (
				<section className="start-home-work" aria-labelledby="start-home-work-title">
					<h3 className="start-home-work-title" id="start-home-work-title">Open work</h3>
					<ul className="start-home-work-list">{work}</ul>
				</section>
			)}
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
	/** Why Switch to Plan was refused, or "Plan saved: <title>"; shown while the session runs. */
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
	/** While a Switch… choice runs (M8b): what it switches to, "Codex" or "Code". Switch to Plan leaves it unset. */
	switchingTo?: string;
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

/** A CLI's login in this window: its lines, and how it ended. */
export interface LoginView {
	busy: boolean;
	/** The login's output, cleaned in main: plain text, URLs not links. */
	lines: string[];
	error?: string;
	/** The login couldn't start here: the command to run in Terminal. */
	terminal?: string;
}

/** The signed-out error state's one line and button: Sign in…, or the Terminal command and Check again. Text only (invariant 10). */
function SignIn({ cli, login, onSignIn, onCheckSignIn }: { cli: Cli; login?: LoginView; onSignIn(cli: Cli): void; onCheckSignIn(cli: Cli): void }) {
	const busy = login?.busy ?? false;
	return (
		<div className="panel-signin">
			{login?.terminal ? (
				<>
					<p>Run this in Terminal, then check again: <code>{login.terminal}</code></p>
					<p>
						<button type="button" className="button" disabled={busy} aria-busy={busy} onClick={() => onCheckSignIn(cli)}>{busy ? "Checking…" : "Check again"}</button>
					</p>
				</>
			) : (
				<p>
					<button type="button" className="button" disabled={busy} aria-busy={busy} onClick={() => onSignIn(cli)}>{busy ? "Waiting for sign-in…" : "Sign in…"}</button>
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
	onSwitchToPlan(key: string): void;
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
}

export function SessionPanel({
	session, label: name, active, rows, hidden, questionErrors, sendError, onSend, onStop, onAnswer, onSwitchToPlan, onSwitchMenu, onSetModel, build, onStopBuild, onReview,
	savedModels, connected, plannerDefault, proposalErrors, onProposal, onDismissProposal,
	login, onSignIn, onCheckSignIn, work, ...planActions
}: Props) {
	const composer = useRef<HTMLTextAreaElement>(null);
	const label = CLI_LABELS[session.cli];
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
			: { starting: "starting…", idle: "", working: "working…", waiting: "waiting for you", exited: "ended", switching: `switching to ${session.switchingTo ?? "Plan"}…`, error: "failed" }[session.status];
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
					<span className="panel-who">{label}{session.version ? ` ${session.version}` : ""} · <span className="mode-word">{MODE_LABELS[session.mode]}</span></span>
					<span className="panel-limits">{` · ${MODE_LIMITS[session.mode]}`}</span>
				</span>
				<span className="panel-state">
					{buildChoice && <span className="panel-choice">{buildChoice}</span>}
					{build && <span className="panel-progress">{` · ${build.done}/${build.total}`}</span>}
					<span className="panel-status" aria-live="polite">{status && ` · ${status}`}</span>
					{build && onReview && <button type="button" className="button button-small" disabled={starting} onClick={() => onReview(build.id)}>Review</button>}
					{build && onStopBuild && (
						// Once the session has ended, the Build is already paused: closing it shows Resume.
						<button type="button" className="button button-small" disabled={starting} onClick={() => onStopBuild(session.key)}>
							{session.status === "exited" || session.status === "error" ? "Close" : "Stop Build"}
						</button>
					)}
					{!build && onSetModel && session.status !== "error" && session.status !== "exited" && (
						<SessionPicker models={session.models} model={session.model} effort={session.effort}
							disabled={session.status !== "idle"} reason={session.status === "working" || session.status === "waiting" ? "Wait for the turn to end." : "Wait for the session to start."}
							onChange={(model, effort) => model !== undefined && onSetModel(session.key, model, effort)} />
					)}
					{session.mode === "discuss" && (
						<button type="button" className="button button-small" aria-keyshortcuts="Meta+Shift+P"
							disabled={!running} aria-busy={switching && !session.switchingTo} onClick={() => onSwitchToPlan(session.key)}>
							{switching && !session.switchingTo ? "Switching…" : "Switch to Plan"}
						</button>
					)}
					{/* M8b: last in the group. A native menu of the valid targets; enabled only while the session is idle. */}
					{!build && session.mode !== "build" && onSwitchMenu && session.status !== "error" && session.status !== "exited" && (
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
}

/** The centre for a selected thread that isn't running: what it was, and Resume. A paused Build also offers Review and Discard. */
export function PastThreadPanel({ thread, label: name, busy, error, onResume, build, onReview, onDiscard, ...planActions }: PastProps) {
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

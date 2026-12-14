import { Fragment, useEffect, useRef, useState } from "react";
import type { AgentStatus, BuildView, ChatRow, Cli, Mode } from "../main/policy.ts";
import { Composer, Transcript } from "./Chat.tsx";
import { buildState, CLI_LABELS, MODE_LABELS, MODE_LIMITS, plain, planChangeLine, setupWarning } from "./labels.ts";

/** A tab's state: the agent's own (idle, working, waiting) while it runs, else Lokkit's. */
export type SessionStatus = "starting" | "idle" | "working" | "waiting" | "exited" | "switching" | "error";

/** The session's agent is running: its own state, not Lokkit's. */
export const isRunning = (status: SessionStatus): boolean => status === "idle" || status === "working" || status === "waiting";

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
	/** A Build session's Build. */
	build?: PanelBuild;
	/** Stop Build: ends the session, by its key. The Build stays, paused. */
	onStopBuild?(key: string): void;
	onReview?(buildId: string): void;
	/** This CLI's login in this window, if one ran. */
	login?: LoginView;
	onSignIn(cli: Cli): void;
	onCheckSignIn(cli: Cli): void;
}

export function SessionPanel({
	session, label: name, active, rows, hidden, questionErrors, sendError, onSend, onStop, onAnswer, onSwitchToPlan, build, onStopBuild, onReview,
	login, onSignIn, onCheckSignIn, ...planActions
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
			: { starting: "starting…", idle: "", working: "working…", waiting: "waiting for you", exited: "ended", switching: "switching to Plan…", error: "failed" }[session.status];
	const starting = !session.id || session.status === "starting" || switching;
	const warn = session.expectedVersion !== undefined && session.version !== session.expectedVersion;
	const chatStatus = agentStatus(session.status);
	const { id } = session;

	return (
		<main className="panel" data-mode={session.mode} id={`panel-${session.key}`} hidden={!active} aria-label={name}>
			<div className="panel-header">
				{/* Only the limits shrink; the CLI and mode never do, and the progress, state and buttons wrap to a second line when they don't fit (row 51, MF11). */}
				<span className="panel-what">
					<span className="panel-who">{label}{session.version ? ` ${session.version}` : ""} · <span className="mode-word">{MODE_LABELS[session.mode]}</span></span>
					<span className="panel-limits">{` · ${MODE_LIMITS[session.mode]}`}</span>
				</span>
				<span className="panel-state">
					{build && <span className="panel-progress">{` · ${build.done}/${build.total}`}</span>}
					<span className="panel-status" aria-live="polite">{status && ` · ${status}`}</span>
					{build && onReview && <button type="button" className="button button-small" disabled={starting} onClick={() => onReview(build.id)}>Review</button>}
					{build && onStopBuild && (
						// Once the session has ended, the Build is already paused: closing it shows Resume.
						<button type="button" className="button button-small" disabled={starting} onClick={() => onStopBuild(session.key)}>
							{session.status === "exited" || session.status === "error" ? "Close" : "Stop Build"}
						</button>
					)}
					{session.cli === "claude" && session.mode === "discuss" && (
						<button type="button" className="button button-small" aria-keyshortcuts="Meta+Shift+P"
							disabled={!running} aria-busy={switching} onClick={() => onSwitchToPlan(session.key)}>
							{switching ? "Switching…" : "Switch to Plan"}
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
						onAnswer={(questionId, answers) => id && onAnswer(id, questionId, answers)} />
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

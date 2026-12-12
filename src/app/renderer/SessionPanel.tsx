import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import { Fragment, useEffect, useRef, useState } from "react";
import type { BuildView, Cli, Mode } from "../main/policy.ts";
import { buildState, CLI_LABELS, MODE_LABELS, MODE_LIMITS, plain, planChangeLine, setupWarning } from "./labels.ts";

export type SessionStatus = "starting" | "running" | "exited" | "switching" | "error";

export interface SessionView {
	/** Stable key for this tab, known before main assigns the session id. */
	key: string;
	id: string | null;
	cli: Cli;
	mode: Mode;
	status: SessionStatus;
	exitCode?: number;
	error?: string;
	/** Why Switch to Plan was refused, or "Plan saved: <title>"; shown while the session runs. */
	notice?: string;
	/** When the notice was set, so the same text set again shows again. */
	noticeAt?: number;
	version?: string | null;
	expectedVersion?: string;
}


// One output subscription for the page, so output that arrives before a panel attaches is kept.
// Output for a session the page has dropped is discarded, not kept forever (review F10).
const sinks = new Map<string, (data: string) => void>();
const pending = new Map<string, string[]>();
const dropped = new Set<string>();
window.lokkit.onData((id, data) => {
	const sink = sinks.get(id);
	if (sink) sink(data);
	else if (!dropped.has(id)) {
		const list = pending.get(id);
		if (list) list.push(data);
		else pending.set(id, [data]);
	}
});

/** Forget a session's output, now and from now on: its row closed, or it ended with no row. */
export function dropOutput(id: string): void {
	dropped.add(id);
	sinks.delete(id);
	pending.delete(id);
}

/** Keep a session's output again: a resumed thread runs under the id it had when it was dropped. */
export function acceptOutput(id: string): void {
	dropped.delete(id);
}

// Every panel fills the same area, so the last fitted size is the best size for a new session.
let lastSize = { cols: 80, rows: 24 };
export const terminalSize = (): { cols: number; rows: number } => lastSize;

// Main accepts at most 64 KiB per write. 16,384 UTF-16 units are at most 48 KiB of UTF-8; never
// split a surrogate pair.
function* chunks(data: string): Generator<string> {
	for (let start = 0; start < data.length;) {
		let end = Math.min(start + 16_384, data.length);
		if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1]!)) end -= 1;
		yield data.slice(start, end);
		start = end;
	}
}

const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const ANSI = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;

/** The terminal's colours, from the `--color-terminal-*` tokens on the panel's own element, so a panel can override them (its mode's cursor). */
function theme(element: Element): ITheme {
	const style = getComputedStyle(element);
	const read = (name: string) => style.getPropertyValue(`--color-terminal-${name}`).trim();
	const background = read("bg");
	// The 16 ANSI keys: black … white, then brightBlack … brightWhite.
	const palette = Object.fromEntries(ANSI.flatMap((name) => [
		[name, read(name)],
		[`bright${name[0]!.toUpperCase()}${name.slice(1)}`, read(`bright-${name}`)],
	]));
	return { ...palette, background, foreground: read("fg"), cursor: read("cursor"), cursorAccent: background, selectionBackground: read("selection") };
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
 * or undefined once it's done. Lokkit writes nothing into the running terminal for any of them.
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
	screenReader: boolean;
	onSwitchToPlan(key: string): void;
	/** A Build session's Build. */
	build?: PanelBuild;
	/** Stop Build: ends the session, by its key. The Build stays, paused. */
	onStop?(key: string): void;
	onReview?(buildId: string): void;
}

export function SessionPanel({ session, label: name, active, screenReader, onSwitchToPlan, build, onStop, onReview, ...planActions }: Props) {
	const mount = useRef<HTMLDivElement>(null);
	const terminal = useRef<Terminal | null>(null);
	const fit = useRef<FitAddon | null>(null);
	const live = useRef(session);
	live.current = session;
	const label = CLI_LABELS[session.cli];
	// A refused switch's reason shows in the status until the next keystroke (spec).
	const [noticeShown, setNoticeShown] = useState(false);
	useEffect(() => setNoticeShown(Boolean(session.notice)), [session.notice, session.noticeAt]);

	const refit = () => {
		if (!mount.current || mount.current.offsetParent === null) return; // hidden: no size to fit
		try {
			fit.current?.fit();
		} catch {
			// not measurable yet; the next resize refits
		}
	};

	// The terminal lives as long as the panel, so a hidden panel keeps its buffer.
	useEffect(() => {
		const term = new Terminal({
			fontFamily: token("--font-mono"),
			fontSize: 13,
			scrollback: 10_000,
			theme: theme(mount.current!),
			// Lifts text a CLI drew too faint for WCAG AA (F10); accepted on 2026-12-12.
			minimumContrastRatio: 4.5,
			screenReaderMode: screenReader,
			// OSC 8 links in output do nothing: no confirm dialog, no navigation (spec; review F12).
			linkHandler: { activate: () => {} },
		});
		const fitAddon = new FitAddon();
		term.loadAddon(fitAddon);
		term.open(mount.current!);
		// F6 and ⇧F6 must leave the terminal (spec; live check AP5). xterm would send them to the CLI
		// and cancel the event; returning false leaves them unhandled, so Electron hands them to the app
		// menu's Focus Threads and Focus Plans.
		term.attachCustomKeyEventHandler((event) => !(event.key === "F6" && !event.altKey && !event.ctrlKey && !event.metaKey));
		terminal.current = term;
		fit.current = fitAddon;
		// Before the first fit, so that fit sets the size new sessions and Switch to Plan use (review F3).
		const resized = term.onResize(({ cols, rows }) => {
			lastSize = { cols, rows };
			const { id } = live.current;
			if (id) window.lokkit.resize(id, cols, rows);
		});
		refit();
		// No title handler: OSC title changes are ignored. No links addon.
		const input = term.onData((data) => {
			const { id, status } = live.current;
			// While it restarts (Switch to Plan, Request changes, a planner hand-off), main holds the keys for the new process (row 47).
			if (!id || (status !== "running" && status !== "switching")) return;
			for (const chunk of chunks(data)) window.lokkit.write(id, chunk);
		});
		const keyed = term.onKey(() => setNoticeShown(false));
		const observer = new ResizeObserver(refit);
		observer.observe(mount.current!);
		const scheme = matchMedia("(prefers-color-scheme: dark)");
		// Setting the theme never clears the buffer.
		const onScheme = () => {
			if (mount.current) term.options.theme = theme(mount.current);
		};
		scheme.addEventListener("change", onScheme);
		// ponytail: the prototype picker's switch (plan B task 1); this listener is removed in task 11.
		window.addEventListener("lokkit:tokens", onScheme);
		return () => {
			window.removeEventListener("lokkit:tokens", onScheme);
			scheme.removeEventListener("change", onScheme);
			observer.disconnect();
			resized.dispose();
			keyed.dispose();
			input.dispose();
			term.dispose();
		};
		// Created once; screenReader is synced by its own effect below.
	}, []);

	// Route this session's output here once main has given it an id, and match the PTY to our size.
	useEffect(() => {
		const term = terminal.current;
		const { id } = session;
		if (!term || !id) return;
		sinks.set(id, (data) => term.write(data));
		for (const data of pending.get(id) ?? []) term.write(data);
		pending.delete(id);
		window.lokkit.resize(id, term.cols, term.rows);
		return () => {
			sinks.delete(id);
		};
	}, [session.id]);

	const previous = useRef(session.status);
	useEffect(() => {
		const term = terminal.current;
		const before = previous.current;
		previous.current = session.status;
		if (!term || before === session.status) return;
		// Only once the CLI has ended: while it runs, it draws the whole screen, and a line written
		// now lands inside it (spec; live check RF3). Switching and refusals show in the header.
		if (session.status === "exited") {
			term.write(session.error
				? `\r\n— Switch to Plan failed: ${plain(session.error)} —\r\n`
				: `\r\n— session ended (exit ${session.exitCode ?? "?"}) —\r\n`);
		}
	}, [session.status, session.exitCode, session.error]);

	useEffect(() => {
		if (terminal.current) terminal.current.options.screenReaderMode = screenReader;
	}, [screenReader]);

	// A mode change can change the panel's terminal tokens (the cursor takes the mode colour in some directions).
	useEffect(() => {
		if (terminal.current && mount.current) terminal.current.options.theme = theme(mount.current);
	}, [session.mode]);

	useEffect(() => {
		if (!active) return;
		refit();
		terminal.current?.focus();
	}, [active]);

	const switching = session.status === "switching";
	const status = session.status === "running" && noticeShown && session.notice
		? session.notice
		: build
			// A Build restarts for a change request; one whose session ended is paused, not over.
			? { starting: "starting…", running: build.status === "active" && build.planChange ? "plan change" : build.ready ? "Ready to review" : "", exited: "paused", switching: "restarting…", error: "failed" }[session.status]
			: { starting: "starting…", running: "", exited: "ended", switching: "switching to Plan…", error: "failed" }[session.status];
	const starting = !session.id || session.status === "starting" || switching;
	const warn = session.expectedVersion !== undefined && session.version !== session.expectedVersion;

	return (
		<main className="panel" data-mode={session.mode} id={`panel-${session.key}`} hidden={!active} aria-label={name}>
			<div className="panel-header">
				{/* The CLI, mode and limits shrink; the progress, state and buttons never do, and wrap to a second line when they don't fit (row 51, MF11). */}
				<span className="panel-what">{label}{session.version ? ` ${session.version}` : ""} · <span className="mode-word">{MODE_LABELS[session.mode]}</span> · {MODE_LIMITS[session.mode]}</span>
				<span className="panel-state">
					{build && <span className="panel-progress">{` · ${build.done}/${build.total}`}</span>}
					<span className="panel-status" aria-live="polite">{status && ` · ${status}`}</span>
					{build && onReview && <button type="button" className="button button-small" disabled={starting} onClick={() => onReview(build.id)}>Review</button>}
					{build && onStop && (
						// Once the session has ended, the Build is already paused: closing it shows Resume.
						<button type="button" className="button button-small" disabled={starting} onClick={() => onStop(session.key)}>
							{session.status === "exited" || session.status === "error" ? "Close" : "Stop Build"}
						</button>
					)}
					{/* canSwitchToPlan in policy.ts: Codex ignores a new prompt on resume (row B). */}
					{session.cli === "claude" && session.mode === "discuss" && (
						<button type="button" className="button button-small" aria-keyshortcuts="Meta+Shift+P"
							disabled={!session.id || session.status === "starting" || switching || session.status === "error"}
							aria-busy={switching} onClick={() => onSwitchToPlan(session.key)}>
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
			<div className="terminal-wrap" hidden={session.status === "error"}>
				<div className="terminal" ref={mount} />
			</div>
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
				<span className="panel-what">{CLI_LABELS[thread.cli]} · <span className="mode-word">{MODE_LABELS[thread.mode]}</span> · {MODE_LIMITS[thread.mode]}</span>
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

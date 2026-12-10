import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import type { Cli, Mode } from "../main/policy.ts";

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
	/** Why Switch to Plan was refused; the session kept running. */
	notice?: string;
	version?: string | null;
	expectedVersion?: string;
}

export const CLI_LABELS: Record<Cli, string> = { claude: "Claude Code", codex: "Codex" };
export const MODE_LABELS: Record<Mode, string> = { discuss: "Discuss", plan: "Plan" };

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

/** Forget a session's output, now and from now on: its tab closed, or it ended with no tab. */
export function dropOutput(id: string): void {
	dropped.add(id);
	sinks.delete(id);
	pending.delete(id);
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

function theme(): ITheme {
	const background = token("--color-terminal-bg");
	const foreground = token("--color-terminal-fg");
	return { background, foreground, cursor: foreground, cursorAccent: background, selectionBackground: token("--color-terminal-selection") };
}

// Lokkit's own lines in the terminal carry no control characters, whatever a message contains.
const plain = (text: string): string => text.replace(/[\u0000-\u001F\u007F-\u009F]/g, " ");

interface Props {
	session: SessionView;
	active: boolean;
	screenReader: boolean;
	onSwitchToPlan(key: string): void;
}

export function SessionPanel({ session, active, screenReader, onSwitchToPlan }: Props) {
	const mount = useRef<HTMLDivElement>(null);
	const terminal = useRef<Terminal | null>(null);
	const fit = useRef<FitAddon | null>(null);
	const live = useRef(session);
	live.current = session;
	const label = CLI_LABELS[session.cli];
	// A refused switch's reason shows in the status until the next keystroke (spec).
	const [noticeShown, setNoticeShown] = useState(false);
	useEffect(() => setNoticeShown(Boolean(session.notice)), [session.notice]);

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
			theme: theme(),
			screenReaderMode: screenReader,
			// OSC 8 links in output do nothing: no confirm dialog, no navigation (spec; review F12).
			linkHandler: { activate: () => {} },
		});
		const fitAddon = new FitAddon();
		term.loadAddon(fitAddon);
		term.open(mount.current!);
		// F6 must leave the terminal (spec; live check AP5). xterm would send it to the CLI as ESC[17~
		// and cancel the event; returning false leaves it unhandled, so Electron hands it to the app
		// menu's Focus Session Tabs.
		term.attachCustomKeyEventHandler((event) => !(event.key === "F6" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey));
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
			if (!id || status !== "running") return;
			for (const chunk of chunks(data)) window.lokkit.write(id, chunk);
		});
		const keyed = term.onKey(() => setNoticeShown(false));
		const observer = new ResizeObserver(refit);
		observer.observe(mount.current!);
		const scheme = matchMedia("(prefers-color-scheme: dark)");
		const onScheme = () => {
			term.options.theme = theme();
		};
		scheme.addEventListener("change", onScheme);
		return () => {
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
		if (session.status === "switching") term.write("\r\n— switching to Plan —\r\n");
		if (before === "switching" && session.status === "running" && session.notice) {
			term.write(`\r\n— Switch to Plan: ${plain(session.notice)} —\r\n`);
		}
		if (session.status === "exited") {
			term.write(session.error
				? `\r\n— Switch to Plan failed: ${plain(session.error)} —\r\n`
				: `\r\n— session ended (exit ${session.exitCode ?? "?"}) —\r\n`);
		}
	}, [session.status, session.exitCode, session.error, session.notice]);

	useEffect(() => {
		if (terminal.current) terminal.current.options.screenReaderMode = screenReader;
	}, [screenReader]);

	useEffect(() => {
		if (!active) return;
		refit();
		terminal.current?.focus();
	}, [active]);

	const switching = session.status === "switching";
	const status = session.status === "running" && noticeShown && session.notice
		? session.notice
		: { starting: "starting…", running: "", exited: "ended", switching: "", error: "failed" }[session.status];
	const warn = session.expectedVersion !== undefined && session.version !== session.expectedVersion;

	return (
		<section className="panel" data-mode={session.mode} role="tabpanel" id={`panel-${session.key}`} hidden={!active}
			aria-labelledby={`tab-${session.key}`}>
			<div className="panel-header">
				<span className="panel-title">
					{label}{session.version ? ` ${session.version}` : ""} · <span className="mode-word">{MODE_LABELS[session.mode]}</span> · read-only: can't change the project
					<span className="panel-status" aria-live="polite">{status && ` · ${status}`}</span>
				</span>
				{/* canSwitchToPlan in policy.ts: Codex ignores a new prompt on resume (row B). */}
				{session.cli === "claude" && session.mode === "discuss" && (
					<button type="button" className="button button-small" aria-keyshortcuts="Meta+Shift+P"
						disabled={!session.id || session.status === "starting" || switching || session.status === "error"}
						aria-busy={switching} onClick={() => onSwitchToPlan(session.key)}>
						{switching ? "Switching…" : "Switch to Plan"}
					</button>
				)}
			</div>
			{warn && (
				<div className="panel-warning" role="status">
					{session.version
						? `${label} ${session.version} differs from the last verified ${session.expectedVersion}. Run the live-session checklist before relying on its limits.`
						: `Lokkit couldn't read the ${label} version (last verified ${session.expectedVersion}). Run the live-session checklist before relying on its limits.`}
				</div>
			)}
			{session.status === "error" && <p className="panel-error" role="alert">{session.error}</p>}
			<div className="terminal-wrap" hidden={session.status === "error"}>
				<div className="terminal" ref={mount} />
			</div>
		</section>
	);
}

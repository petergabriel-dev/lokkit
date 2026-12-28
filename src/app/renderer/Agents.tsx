import { useEffect, useRef, useState, type RefObject } from "react";
import { COMMANDS, type CommandName } from "../main/copy.ts";
import type { AuthStatus, Cli } from "../main/policy.ts";
import { CLI_LABELS, CLIS } from "./labels.ts";
import type { LoginView } from "./SessionPanel.tsx";

/** Each agent's last status; none yet: it's still being checked for the first time. */
export type AgentStatuses = Readonly<Partial<Record<Cli, AuthStatus>>>;

export interface AgentListProps {
	agents: AgentStatuses;
	logins: Readonly<Partial<Record<Cli, LoginView>>>;
	onSignIn(cli: Cli): void;
	/** Cancels the agent's running sign-in. */
	onCancel(cli: Cli): void;
	onCheckAgain(cli: Cli): void;
	/** Copies a shown command, by its name; false when nothing was copied. */
	onCopy(command: CommandName): Promise<boolean>;
	/** What takes the focus when the focused row has no button left. */
	rest: RefObject<HTMLButtonElement | null>;
}

export interface AgentsProps extends Omit<AgentListProps, "rest"> {
	onContinue(): void;
	/** Over an open project, from "Set up an agent": the title takes the focus, so the screen is announced. */
	overProject?: boolean;
}

const STEPS = [["Discuss", "Talk the work through."], ["Plan", "Agree the tasks first."], ["Build", "Review it, then merge."]] as const;

/** How long Copy reads "Copied". */
const COPIED_MS = 1600;

/**
 * Welcome and agents (OpenProject.md): what Lokkit does, each agent's state, and the access agents get. Lokkit
 * only shows an install command, never runs it, and an agent's own login does the signing in (invariant 6).
 */
export function Agents({ onContinue, overProject, ...list }: AgentsProps) {
	const { agents } = list;
	const next = useRef<HTMLButtonElement>(null);
	const title = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		if (overProject) title.current?.focus();
	}, [overProject]);

	const ready = CLIS.some((cli) => agents[cli]?.signedIn);
	const checked = CLIS.every((cli) => agents[cli]);
	return (
		<main className="setup">
			<div className="setup-intro">
				<div className="setup-words">
					<h1 ref={title} tabIndex={overProject ? -1 : undefined}>Welcome to Lokkit</h1>
					<p className="muted">Discuss, plan and build with your own coding agents.</p>
				</div>
				<div className="folder folder-row" aria-hidden="true"><FolderCards /></div>
				<div className="setup-steps">
					{STEPS.map(([title, text]) => <div key={title}><p className="setup-step">{title}</p><p className="muted">{text}</p></div>)}
				</div>
			</div>
			<section className="setup-card" aria-labelledby="setup-agents">
				<div>
					<h2 id="setup-agents">Your agents</h2>
					<p className="muted">One is enough. You can add more later.</p>
				</div>
				<AgentList {...list} rest={next} />
				<div>
					<p className="setup-step">Agents have full access to your Mac</p>
					<p>They run as you, and can change any file or run any command without asking first. Only Lokkit's own data is protected.</p>
				</div>
				<div className="setup-foot">
					<span className="muted">{ready ? "Nothing starts until you send a message." : checked ? "Your first message needs an agent." : ""}</span>
					<button type="button" className={ready ? "button button-primary" : "button"} disabled={!ready && !checked} ref={next} onClick={onContinue}>
						{ready || !checked ? "Continue" : "Set up later"}
					</button>
				</div>
			</section>
		</main>
	);
}

/** Each agent's row: on Welcome and agents, and on Settings' Agents section. */
export function AgentList({ agents, logins, onSignIn, onCancel, onCheckAgain, onCopy, rest }: AgentListProps) {
	// The one agent whose install help is open. It shows only while that agent isn't found.
	const [open, setOpen] = useState<Cli>();
	const list = useRef<HTMLUListElement>(null);
	// The row that has the focus. When its focused button goes away, the focus moves to the row's next one, or to `rest`.
	const held = useRef<Cli>(undefined);
	const row = (cli: Cli) => list.current?.querySelector<HTMLElement>(`[data-agent="${cli}"]`);

	useEffect(() => {
		if (open) row(open)?.scrollIntoView({ block: "nearest" });
	}, [open]);
	useEffect(() => {
		if (held.current && (document.activeElement ?? document.body) === document.body) (row(held.current)?.querySelector("button") ?? rest.current)?.focus();
	});

	const ready = CLIS.some((cli) => agents[cli]?.signedIn);
	const signingIn = CLIS.some((cli) => logins[cli]?.busy && !logins[cli].checking);
	const lead = ready || signingIn ? undefined : CLIS.find((cli) => agents[cli] && !agents[cli].missing && !logins[cli]?.terminal);
	return (
		<ul className="setup-agents" ref={list}>
			{CLIS.map((cli) => (
				<li key={cli} data-agent={cli} onFocus={() => { held.current = cli; }}
					// Not when the window itself loses the focus, as it does to the browser during a sign-in.
					onBlur={(event) => { if (document.activeElement !== event.target) held.current = undefined; }}>
					<AgentRow cli={cli} status={agents[cli]} login={logins[cli]} ready={ready} lead={lead === cli} open={open === cli}
						onToggle={() => setOpen(open === cli ? undefined : cli)} onSignIn={onSignIn} onCancel={onCancel} onCheckAgain={onCheckAgain} onCopy={onCopy} />
				</li>
			))}
		</ul>
	);
}

interface RowProps extends Omit<AgentListProps, "agents" | "logins" | "rest"> {
	cli: Cli;
	status: AuthStatus | undefined;
	login: LoginView | undefined;
	/** Some agent is ready, so this one isn't needed yet. */
	ready: boolean;
	/** Its Sign in… is the screen's primary button. */
	lead: boolean;
	open: boolean;
	onToggle(): void;
}

// One agent: its line, its buttons, and what's opened below. The first button stays the same element from state to
// state, so it keeps the focus as its label changes.
function AgentRow({ cli, status, login, ready, lead, open, onToggle, onSignIn, onCancel, onCheckAgain, onCopy }: RowProps) {
	const name = CLI_LABELS[cli];
	const checking = !status || login?.checking === true;
	const still = login?.error !== undefined;
	const signingIn = login?.busy === true && !checking;
	const missing = status?.missing === true;
	const needs = ready ? "muted" : "needs";

	const [line, tone] = status?.signedIn ? [status.version ?? "Found on this Mac", "muted"]
		: checking ? ["Checking…", "muted"]
		: signingIn ? ["Finish in your browser", needs]
		: missing ? (still ? ["Still not found", "danger"] : ["Not found on this Mac", needs])
		: still ? ["Still not signed in", "danger"]
		: login?.terminal ? ["Sign-in couldn't start from Lokkit", "danger"]
		: ["Not signed in", needs];
	const [help, command]: [string?, CommandName?] = !status || status.signedIn ? []
		: missing ? (!open ? [] : still
			? ["Lokkit looked in every folder on your shell's PATH. Run this in a new Terminal window to see if it installed.", `${cli}-version`]
			: ["Paste this into Terminal. When it finishes, check again.", `${cli}-install`])
		: login?.terminal ? ["Run this in Terminal, then check again.", `${cli}-login`] : [];
	const lines = !status?.signedIn && !missing && (signingIn || still) ? login?.lines ?? [] : [];

	const again = (
		<button type="button" className="button" aria-label={`Check again: ${name}`} aria-disabled={checking} aria-busy={checking || undefined} onClick={() => !checking && onCheckAgain(cli)}>Check again</button>
	);
	return (
		<>
			<div className="setup-agent">
				<div>
					<p className="setup-step">{name}</p>
					<p className="setup-line" data-tone={tone} role="status">{line}</p>
				</div>
				{status && (
					<div className="setup-actions">
						{status.signedIn ? <span className="setup-signed-in">Signed in</span>
							: missing ? <button type="button" className="button" aria-expanded={open} aria-label={open ? `Hide how to install ${name}` : `How to install ${name}`} onClick={onToggle}>{open ? "Hide" : "How to install"}</button>
							: login?.terminal ? again
							// A double-click on Sign in… lands on the Cancel that takes its place: only a click of its own cancels.
							: signingIn ? <button type="button" className="button button-quiet" aria-label={`Cancel: ${name}`} onClick={(event) => event.detail < 2 && onCancel(cli)}>Cancel</button>
							: <button type="button" className={lead ? "button button-primary" : "button"} aria-label={`Sign in: ${name}`} aria-disabled={checking || undefined} onClick={() => !checking && onSignIn(cli)}>Sign in…</button>}
						{missing && open && again}
					</div>
				)}
			</div>
			{help && command && (
				<div className="setup-help">
					<p>{help}</p>
					<CommandBox command={command} label={name} onCopy={onCopy} />
				</div>
			)}
			{lines.length > 0 && (
				<div className="panel-signin-lines">
					{lines.map((text, i) => <p key={i} className="chat-row chat-notice">{text}</p>)}
				</div>
			)}
		</>
	);
}

/** A command to run in Terminal, with Copy. `label` names what it's for, in the button's own name. */
export function CommandBox({ command, label, onCopy }: { command: CommandName; label: string; onCopy(command: CommandName): Promise<boolean> }) {
	// The command last copied, so another command in the same box starts at Copy.
	const [copied, setCopied] = useState<CommandName>();
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	const copy = async () => {
		if (!await onCopy(command).catch(() => false)) return;
		setCopied(command);
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setCopied(undefined), COPIED_MS);
	};
	const word = copied === command ? "Copied" : "Copy";
	return (
		<div className="command-box">
			<code>{COMMANDS[command]}</code>
			<button type="button" className="button button-quiet" aria-label={`${word}: ${label}`} onClick={() => void copy()}>{word}</button>
		</div>
	);
}

/** The conversation, the Build and the plan of First run's folder, back to front; here they stand in a row. */
export function FolderCards() {
	const lines = (n: number) => Array.from({ length: n }, (_, i) => <span key={i} className="folder-line" />);
	return (
		<>
			<div className="folder-card folder-conversation">{lines(5)}</div>
			<div className="folder-card folder-build">{lines(5)}</div>
			<div className="folder-card folder-plan">{lines(6)}</div>
		</>
	);
}

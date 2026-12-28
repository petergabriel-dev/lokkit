import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { Cli, ConnectionScope, DefaultsResult, McpAllowlistResult, McpServersResult, ProjectSettingsResult, SettingsSection, SetupCommandResult } from "../main/policy.ts";
import type { RecentProject } from "../main/store.ts";
import { AgentList, type AgentListProps } from "./Agents.tsx";
import { IconButton } from "./Icon.tsx";
import { ConnectionsSection } from "./SettingsConnections.tsx";
import { agentOption, AWAY_MINUTES, CLIS, isAwayMinutes } from "./labels.ts";

/** The sections there are, in order (Settings.md). `project`: it shows one project's settings, so it needs a saved one (D14). */
const SECTIONS: readonly { id: SettingsSection; label: string; project?: boolean }[] = [
	{ id: "agents", label: "Agents" },
	{ id: "connections", label: "Connections", project: true },
	{ id: "defaults", label: "Defaults", project: true },
	{ id: "builds", label: "Builds", project: true },
];

/** The section used last, for the next time Settings opens in any tab. */
const LAST = "lokkit.settings.section";
export const rememberSection = (section: SettingsSection) => localStorage.setItem(LAST, section);
export const lastSection = (): SettingsSection => SECTIONS.find((s) => s.id === localStorage.getItem(LAST))?.id ?? "general";

/** What a new conversation or a planner starts with. */
export type Choice = { cli: Cli; model?: string; effort?: string };
/** `awayMinutes` is the project's away time; unset means 5. */
export type DefaultsValue = { home?: Choice; planner?: Choice; awayMinutes?: number };

/** One project's settings, by its key: main and the server find the project, and check every value again. */
export interface ProjectSettingsApi {
	projectSettings(key: string): Promise<ProjectSettingsResult>;
	setDefaults(key: string, defaults: DefaultsValue): Promise<DefaultsResult>;
	/** Lokkit asks before it saves. */
	setSetupCommand(key: string, command: string): Promise<SetupCommandResult>;
	getConnections(key: string): Promise<McpServersResult>;
	/** Lokkit asks before it saves. */
	setConnection(key: string, name: string, scope: ConnectionScope): Promise<McpAllowlistResult>;
}

export interface SettingsProps {
	/** What was asked for; when it isn't listed, the first section shows. */
	section: SettingsSection;
	/** The saved projects, undefined until they're read, why they weren't, and the one the project sections show. */
	projects: readonly Pick<RecentProject, "key" | "name" | "path">[] | undefined;
	error?: string;
	projectKey?: string;
	onSection(section: SettingsSection): void;
	onProject(key: string): void;
	onClose(): void;
	agents: Omit<AgentListProps, "rest">;
	project: ProjectSettingsApi;
}

/** The Settings page (Settings.md): it covers the project, which stays mounted and running behind it. */
export function Settings({ section, projects, error, projectKey, onSection, onProject, onClose, agents, project }: SettingsProps) {
	const nav = useRef<HTMLElement>(null);
	const listed = SECTIONS.filter((s) => !s.project || !projects || projects.length > 0);
	const shown = listed.find((s) => s.id === section) ?? listed[0]!;

	useEffect(() => nav.current?.querySelector<HTMLElement>("[aria-current]")?.focus(), []);
	// Whatever is open on the page takes Escape first and says so: a dialog, a menu, an open snippet.
	const close = useRef(onClose);
	close.current = onClose;
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && !document.querySelector("dialog[open]")) close.current();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	return (
		<div className="settings">
			<nav className="pane settings-nav" aria-label="Settings" ref={nav}>
				<p className="settings-nav-title" aria-hidden="true">Settings</p>
				<ul>
					{listed.map((s) => (
						<li key={s.id}>
							<button type="button" className="settings-nav-row" aria-current={s === shown ? "page" : undefined} onClick={() => onSection(s.id)}>{s.label}</button>
						</li>
					))}
				</ul>
			</nav>
			<main className="pane settings-main" aria-labelledby="settings-title">
				<header className="settings-head">
					<h1 id="settings-title">{shown.label}</h1>
					{shown.project ? (
						<label className="settings-project">
							Project
							<select className="picker-select" value={projectKey} onChange={(event) => onProject(event.target.value)}>
								{projects?.map((p) => <option key={p.key} value={p.key}>{projects.some((other) => other !== p && other.name === p.name) ? `${p.name} (${p.path})` : p.name}</option>)}
							</select>
						</label>
					) : <span className="settings-everywhere">For all projects</span>}
					<IconButton icon="x" name="Close settings" onClick={onClose} />
				</header>
				{/* Afresh for each section and project: its values are read again, and it scrolls from the top. */}
				<div className="settings-body" key={shown.project ? `${shown.id}:${projectKey}` : shown.id}>
					<div className="settings-column">
						{shown.id === "agents" && <AgentsSection {...agents} />}
						{shown.project && (projectKey === undefined ? <Unread error={error} /> : shown.id === "connections" ? <ConnectionsSection projectKey={projectKey} api={project} />
							: <ProjectSection section={shown.id as "defaults" | "builds"} projectKey={projectKey} api={project} agents={agents.agents} />)}
					</div>
				</div>
			</main>
		</div>
	);
}

/** A request whose answer never came reads as a refusal. */
export const reached = <T,>(answer: Promise<T>) => answer.catch(() => ({ ok: false as const, error: "Lokkit couldn't reach its server. Try again." }));

/**
 * A part of a section: its title, a line about it, at most one button at the right, then its list or fields.
 * `as` a fieldset for a few choices that belong together.
 */
export function Part({ title, about, action, children, as: Tag = "section", busy }: { title: string; about?: ReactNode; action?: ReactNode; children?: ReactNode; as?: "section" | "fieldset"; busy?: boolean }) {
	const id = useId();
	return (
		<Tag className="settings-part" aria-labelledby={id} aria-busy={busy || undefined}>
			<div className="settings-part-head">
				<div>
					<h2 id={id}>{title}</h2>
					{about && <p className="muted">{about}</p>}
				</div>
				{action}
			</div>
			{children}
		</Tag>
	);
}

function AgentsSection(agents: SettingsProps["agents"]) {
	const again = useRef<HTMLButtonElement>(null);
	const checking = CLIS.some((cli) => !agents.agents[cli] || agents.logins[cli]?.checking);
	return (
		<>
			<Part title="Your agents" about="You need one to send a message." action={
				<button type="button" className="button button-quiet" ref={again} aria-disabled={checking} aria-busy={checking || undefined} onClick={() => !checking && CLIS.forEach(agents.onCheckAgain)}>
					{checking ? "Checking…" : "Check again"}
				</button>
			}>
				<AgentList {...agents} rest={again} />
			</Part>
			<Part title="Agents have full access to your Mac">
				<p className="muted settings-note">They run as you, and can change any file or run any command without asking first. Only Lokkit's own data is protected.</p>
			</Part>
		</>
	);
}

interface ProjectSectionProps extends Pick<AgentListProps, "agents"> {
	section: "defaults" | "builds";
	projectKey: string;
	api: ProjectSettingsApi;
}

/** What waits, or why it can't show. */
const Unread = ({ error }: { error: string | undefined }) => (error ? <p className="error" role="alert">{error}</p> : <p className="muted" role="status">Loading…</p>);

/** Defaults and Builds: one project's values, read when the section opens. */
function ProjectSection({ section, projectKey, api, agents }: ProjectSectionProps) {
	const [read, setRead] = useState<ProjectSettingsResult>();
	useEffect(() => {
		let shown = true;
		void reached(api.projectSettings(projectKey)).then((result) => shown && setRead(result));
		return () => void (shown = false);
	}, [projectKey]);
	if (!read?.ok) return <Unread error={read?.error} />;
	if (section === "defaults") return <DefaultsSection saved={read.defaults} models={read.models} agents={agents} read={() => api.projectSettings(projectKey)} onSave={(next) => api.setDefaults(projectKey, next)} />;
	return (
		<CommandPart title="Setup command" about="Runs in each new Build worktree, outside any sandbox, before the agent works there. Leave it empty to run nothing."
			help={<><code>LOKKIT_PROJECT</code> is your project's folder.</>} value={read.setupCommand ?? ""} onSave={(command) => api.setSetupCommand(projectKey, command)} />
	);
}

export const AWAY_ERROR = "Enter a whole number of minutes from 1 to 240.";

/** The Away time field's text as the server keeps it: undefined when empty, a number when valid, else null. */
export function parseAway(text: string): number | undefined | null {
	const trimmed = text.trim();
	if (trimmed === "") return undefined;
	if (!/^\d+$/.test(trimmed)) return null;
	const minutes = Number(trimmed);
	return isAwayMinutes(minutes) ? minutes : null;
}

const ROLES = [["home", "Conversations", "A new conversation starts with these."], ["planner", "Planners", "A planner uses these unless you pick others when you start it."]] as const;

export interface DefaultsSectionProps extends Pick<AgentListProps, "agents"> {
	saved: DefaultsValue;
	models: Extract<ProjectSettingsResult, { ok: true }>["models"];
	/** The values now: a card or another tab may have changed one since the section opened. */
	read(): Promise<ProjectSettingsResult>;
	onSave(next: DefaultsValue): Promise<DefaultsResult>;
}

/** Each choice saves at once. No confirmation: a default grants nothing, and every start checks it again. */
export function DefaultsSection({ saved, models, agents, read, onSave }: DefaultsSectionProps) {
	const [value, setValue] = useState(saved);
	const [busy, setBusy] = useState<Partial<Record<keyof DefaultsValue, boolean>>>({});
	const [errors, setErrors] = useState<Partial<Record<keyof DefaultsValue, string>>>({});
	// One save at a time, each on what is saved by then: the request carries all three, and must change only one.
	const queue = useRef<Promise<unknown>>(Promise.resolve());
	const save = async <K extends keyof DefaultsValue>(part: K, next: DefaultsValue[K]): Promise<boolean> => {
		const was = value[part];
		setValue((all) => ({ ...all, [part]: next }));
		setBusy((all) => ({ ...all, [part]: true }));
		setErrors((all) => ({ ...all, [part]: undefined }));
		const saving = queue.current.then(() => reached((async () => {
			const now = await read();
			if (!now.ok) return now;
			const { [part]: _old, ...others } = now.defaults;
			return onSave({ ...others, ...(next === undefined ? {} : { [part]: next }) });
		})()));
		queue.current = saving;
		const result = await saving;
		setBusy((all) => ({ ...all, [part]: false }));
		if (!result.ok) {
			setValue((all) => ({ ...all, [part]: was }));
			setErrors((all) => ({ ...all, [part]: result.error }));
		}
		return result.ok;
	};
	return (
		<>
			{ROLES.map(([role, title, about]) => (
				<Part key={role} as="fieldset" title={title} about={about} busy={busy[role]}>
					<ChoiceFields value={value[role]} models={models} agents={agents} busy={busy[role]} onPick={(next) => void save(role, next)} />
					{errors[role] && <p className="error" role="alert">{errors[role]}</p>}
				</Part>
			))}
			<Part as="fieldset" title="What now?" about="After Lokkit has been in the background this long and something changed, a conversation gathers open work and suggests what's next." busy={busy.awayMinutes}>
				<AwayField saved={value.awayMinutes} error={errors.awayMinutes} onSave={(minutes) => save("awayMinutes", minutes)} />
			</Part>
		</>
	);
}

/** Agent, Model and Effort. While its last pick saves, a pick does nothing; the selects keep the focus. */
function ChoiceFields({ value, models, agents, busy, onPick }: { value: Choice | undefined; models: DefaultsSectionProps["models"]; agents: AgentListProps["agents"]; busy: boolean | undefined; onPick(next: Choice | undefined): void }) {
	const list = (value && models[value.cli]) ?? [];
	const model = list.find((m) => m.id === value?.model);
	const efforts = model?.efforts ?? [];
	const option = (cli: Cli) => agentOption(cli, CLIS.filter((c) => agents[c]?.signedIn), CLIS.filter((c) => agents[c]?.missing), CLIS.filter((c) => !agents[c]));
	const field = (label: string, now: string, off: boolean, first: string, options: readonly { id: string; label: string }[], pick: (id: string | undefined) => void) => (
		<label className="dialog-field">
			{label}
			<select className="picker-select" value={now} disabled={off} aria-disabled={busy || undefined} onChange={(event) => !busy && pick(options.find((o) => o.id === event.target.value)?.id)}>
				<option value="">{first}</option>
				{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
			</select>
		</label>
	);
	return (
		<div className="settings-choice">
			{field("Agent", value?.cli ?? "", false, "Not set", CLIS.map((cli) => ({ id: cli, label: option(cli) })), (cli) => onPick(cli ? { cli: cli as Cli } : undefined))}
			{field("Model", model?.id ?? "", !value, "Default model", list, (id) => value && onPick({ cli: value.cli, ...(id ? { model: id } : {}) }))}
			{field("Effort", value?.effort !== undefined && efforts.includes(value.effort) ? value.effort : "", !model || efforts.length === 0, "Default effort", efforts.map((id) => ({ id, label: id })),
				(effort) => value && model && onPick({ cli: value.cli, model: model.id, ...(effort ? { effort } : {}) }))}
		</div>
	);
}

/** Saves on Return and on leaving the field, which leaving the page is too. */
function AwayField({ saved, error, onSave }: { saved: number | undefined; error: string | undefined; onSave(minutes: number | undefined): Promise<boolean> }) {
	const [text, setText] = useState(saved?.toString() ?? "");
	const errorId = useId();
	const invalid = parseAway(text) === null;
	const said = invalid ? AWAY_ERROR : error;
	const commit = () => {
		const minutes = parseAway(text);
		if (minutes === null || (minutes ?? AWAY_MINUTES.default) === (saved ?? AWAY_MINUTES.default)) return;
		void onSave(minutes).then((ok) => ok || setText(saved?.toString() ?? ""));
	};
	const left = useRef(commit);
	left.current = commit;
	useEffect(() => () => left.current(), []);
	return (
		<>
			<label className="dialog-field settings-away">
				Away time (minutes)
				<input className="dialog-input" autoComplete="off" inputMode="numeric" placeholder={String(AWAY_MINUTES.default)} value={text} aria-invalid={invalid || undefined} aria-describedby={said ? errorId : undefined}
					onChange={(event) => setText(event.target.value)} onBlur={commit} onKeyDown={(event) => event.key === "Enter" && !event.nativeEvent.isComposing && commit()} />
			</label>
			{said && <p id={errorId} className="error" role="alert">{said}</p>}
		</>
	);
}

const MAX_COMMAND = 2000;

export interface CommandPartProps {
	title: string;
	about: string;
	help?: ReactNode;
	placeholder?: string;
	/** The saved command, or "" when there is none. */
	value: string;
	/** Sends the request. Lokkit asks the user in a native dialog before anything is saved (invariant 10). */
	onSave(command: string): Promise<{ ok: true } | { ok: false; error: string; canceled?: boolean }>;
}

/** A project's own command, with its own Save…. Cancel in the dialog keeps what was typed. */
export function CommandPart({ title, about, help, placeholder, value, onSave }: CommandPartProps) {
	const [saved, setSaved] = useState(value);
	const [command, setCommand] = useState(value);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string>();
	const ids = useId();
	const next = command.trim();
	const off = saving || next === saved.trim();
	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (off) return;
		setSaving(true);
		setError(undefined);
		const result = await reached(onSave(next));
		setSaving(false);
		if (result.ok) setSaved(next);
		else if (!("canceled" in result && result.canceled)) setError(result.error);
	};
	return (
		<Part title={title} about={about}>
			<form className="settings-command" onSubmit={(event) => void submit(event)}>
				<label className="dialog-field">
					Command
					<input type="text" className="dialog-input" value={command} maxLength={MAX_COMMAND} placeholder={placeholder} spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" readOnly={saving}
						aria-invalid={error ? true : undefined} aria-describedby={`${ids}-help ${ids}-error`} onChange={(event) => setCommand(event.target.value)} />
				</label>
				{help && <p id={`${ids}-help`} className="muted">{help}</p>}
				{error && <p id={`${ids}-error`} className="error" role="alert">{error}</p>}
				<button type="submit" className="button button-primary" aria-disabled={off} aria-busy={saving || undefined}>{saving ? "Saving…" : "Save…"}</button>
			</form>
		</Part>
	);
}

export interface SegmentedProps<T extends string> {
	/** What is being chosen: the group's accessible name. */
	name: string;
	options: readonly { value: T; label: string }[];
	value: T;
	/** Whether a choice means "on": chosen, it fills. */
	on(value: T): boolean;
	disabled?: boolean;
	/** A pick here can open a dialog, so the arrows only move the focus; Space and Return pick. */
	asks?: boolean;
	/** The choice stays where it was until this settles. */
	onPick(value: T): void | Promise<unknown>;
}

/** One choice of a few, which acts at once. */
export function Segmented<T extends string>({ name, options, value, on, disabled, asks, onPick }: SegmentedProps<T>) {
	const [busy, setBusy] = useState(false);
	const off = disabled || busy;
	const pick = (next: T) => {
		if (off || next === value) return;
		setBusy(true);
		void Promise.resolve(onPick(next)).finally(() => setBusy(false));
	};
	const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
		if (!step) return;
		event.preventDefault();
		const next = (index + step + options.length) % options.length;
		(event.currentTarget.parentElement!.children[next] as HTMLElement).focus();
		if (!asks) pick(options[next]!.value);
	};
	return (
		<div className="segmented" role="radiogroup" aria-label={name} aria-busy={busy || undefined}>
			{options.map((option, i) => (
				<button key={option.value} type="button" role="radio" aria-checked={option.value === value} aria-disabled={off || undefined} data-on={(option.value === value && on(value)) || undefined}
					tabIndex={option.value === value ? 0 : -1} onKeyDown={(event) => onKey(event, i)} onClick={() => pick(option.value)}>
					{option.label}
				</button>
			))}
		</div>
	);
}

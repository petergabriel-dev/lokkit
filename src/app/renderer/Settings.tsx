import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { AppSetting, AppSettingsResult, AppSettingsView, Cli, ConnectionScope, DefaultsResult, ConnectionResult, ConnectorsResult, McpServersResult, NotifySwitch, OutsideLink, ProjectSettingsResult, ServerInput, ServerRemoveResult, ServerSaveResult, SignInResult, SettingsSection, SetupCommandResult, SnippetListResult, SnippetRead, SnippetRemoved, SnippetSaved, TestCommandResult } from "../main/policy.ts";
import type { RecentProject } from "../main/store.ts";
import { AgentList, type AgentListProps } from "./Agents.tsx";
import { Icon, IconButton } from "./Icon.tsx";
import { ConnectionsSection, useConnectors, type AskedSignIn } from "./SettingsConnections.tsx";
import { agentOption, AWAY_MINUTES, CLIS, isAwayMinutes } from "./labels.ts";
import { changedOutside, cleanName, copyName, deletedOutside, discardQuestion, nameError, SNIPPET_HELP, SNIPPETS_EMPTY, textError } from "./snippetForm.ts";

/** The sections there are, in order (Settings.md). `project`: it shows one project's settings, so it needs a saved one (D14). */
const SECTIONS: readonly { id: SettingsSection; label: string; project?: boolean }[] = [
	{ id: "general", label: "General" },
	{ id: "notifications", label: "Notifications" },
	{ id: "agents", label: "Agents" },
	{ id: "connections", label: "Connections", project: true },
	{ id: "defaults", label: "Defaults", project: true },
	{ id: "builds", label: "Builds", project: true },
	{ id: "snippets", label: "Snippets" },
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
	/** Lokkit asks before it saves. */
	setTestCommand(key: string, command: string): Promise<TestCommandResult>;
	getConnections(key: string): Promise<McpServersResult>;
	/** The claude.ai account's, for every project: a short Claude Code lists them, so it takes seconds. */
	getConnectors(): Promise<ConnectorsResult>;
	/** Lokkit asks before it saves something wider, but never about a connector. */
	setConnection(key: string, name: string, scope: ConnectionScope): Promise<ConnectionResult>;
	/** Lokkit asks before it saves one that will run in more places, or as something else. */
	saveServer(key: string, server: ServerInput): Promise<ServerSaveResult>;
	/** Lokkit asks before it removes it. */
	removeServer(key: string, name: string): Promise<ServerRemoveResult>;
	/** A web server's browser sign-in, for every project, by one agent's own CLI. `serverSignIn` answers once it has ended. */
	serverSignInStatus(name: string, cli: Cli): Promise<SignInResult>;
	serverSignIn(name: string, cli: Cli): Promise<SignInResult>;
	serverSignInOpen(name: string, cli: Cli): Promise<SignInResult>;
	serverSignInCancel(name: string, cli: Cli): Promise<SignInResult>;
	serverSignOut(name: string, cli: Cli): Promise<SignInResult>;
}

/** The user's snippets: by name and the revision the page read, never a path. */
export interface SnippetsApi {
	list(): Promise<SnippetListResult>;
	read(name: string): Promise<SnippetRead>;
	create(name: string, text: string): Promise<SnippetSaved>;
	save(name: string, revision: string, text: string, newName?: string): Promise<SnippetSaved>;
	/** Lokkit asks before it deletes. */
	remove(name: string, revision: string): Promise<SnippetRemoved>;
	reveal(): Promise<{ ok: true } | { ok: false; error: string }>;
}

/** What is open on the page, and may hold something typed. */
export interface SettingsHold {
	/** Runs `then` at once, or once the user discards what isn't saved. */
	leave(then: () => void): void;
	/** Escape's innermost thing: closes it, or asks. False when only the page is open. */
	escape(): boolean;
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
	/** The whole app's settings; undefined until they're read. */
	app: AppSettingsView | undefined;
	onSet(setting: AppSetting): Promise<AppSettingsResult>;
	/** Opens one of Lokkit's fixed links outside it. */
	onLink(name: OutsideLink): Promise<{ ok: true } | { ok: false; error: string }>;
	agents: Omit<AgentListProps, "rest">;
	project: ProjectSettingsApi;
	snippets: SnippetsApi;
	/** Save as Snippet: opens a new snippet with this text. */
	snippetText?: string;
	/** Sign in…, from a chat: Connections opens this server's dialog. */
	signIn?: AskedSignIn;
	/** Set by the page while something is open on it: whoever closes the page or changes the section asks it first. */
	hold: RefObject<SettingsHold | null>;
}

/** The Settings page (Settings.md): it covers the project, which stays mounted and running behind it. */
export function Settings({ section, projects, error, projectKey, onSection, onProject, onClose, app, onSet, onLink, agents, project, snippets, snippetText, signIn, hold }: SettingsProps) {
	const nav = useRef<HTMLElement>(null);
	const listed = SECTIONS.filter((s) => !s.project || !projects || projects.length > 0);
	const shown = listed.find((s) => s.id === section) ?? listed[0]!;

	// Unless what it opened on has the focus already, as a new snippet's Name does.
	useEffect(() => {
		if (!document.activeElement?.closest(".settings")) nav.current?.querySelector<HTMLElement>("[aria-current]")?.focus();
	}, [shown.id]);
	// Whatever is open on the page takes Escape first: a dialog, a menu (which says so), or what `hold` stands for.
	const close = useRef(onClose);
	close.current = onClose;
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && !document.querySelector('dialog[open], [popover="auto"]:popover-open') && !hold.current?.escape()) close.current();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	const connectors = useConnectors(project, shown.id === "connections", onLink);

	return (
		<div className="settings">
			<nav className="pane settings-nav" aria-label="Settings" ref={nav}>
				<p className="settings-nav-title" aria-hidden="true">Settings</p>
				<ul>
					{listed.map((s) => (
						<li key={s.id}>
							<button type="button" className="settings-nav-row" aria-current={s === shown ? "page" : undefined} onClick={() => (s === shown ? hold.current?.escape() : onSection(s.id))}>{s.label}</button>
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
						{shown.id === "general" && (app ? <GeneralSection {...app} onSet={onSet} /> : <Unread error={undefined} />)}
						{shown.id === "notifications" && (app ? <NotificationsSection {...app} onSet={onSet} onLink={onLink} /> : <Unread error={undefined} />)}
						{shown.id === "agents" && <AgentsSection {...agents} />}
						{shown.id === "snippets" && <SnippetsSection snippets={snippets} initialText={snippetText} hold={hold} />}
						{shown.project && (projectKey === undefined ? <Unread error={error} /> : shown.id === "connections" ? <ConnectionsSection projectKey={projectKey} project={projects?.find((p) => p.key === projectKey)?.name ?? "This project"} api={project} saved={app} connectors={connectors} agents={agents.agents} onOpenAgents={() => onSection("agents")} asked={signIn} />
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

const OFF_ON = [{ value: "off", label: "Off" }, { value: "on", label: "On" }] as const;
const APPEARANCES = [{ value: "system", label: "Match the Mac" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }] as const;

/** One setting: its name, a line about it, and its choices at the right. */
const SettingRow = ({ name, line, children }: { name: string; line?: string; children: ReactNode }) => (
	<li className="settings-row">
		<div className="settings-row-name">
			<p>{name}</p>
			{line && <p className="settings-row-line">{line}</p>}
		</div>
		{children}
	</li>
);

const OffOn = ({ name, on, onPick }: { name: string; on: boolean; onPick(on: boolean): Promise<unknown> }) => (
	<Segmented name={name} options={OFF_ON} value={on ? "on" : "off"} on={(value) => value === "on"} onPick={(value) => onPick(value === "on")} />
);

type AppSectionProps = AppSettingsView & Pick<SettingsProps, "onSet">;

/** Saves one of the whole app's settings. The page shows the new value once every tab is told of it, so a failed save changes nothing. */
function useSet({ error, onSet }: Pick<AppSectionProps, "error" | "onSet">) {
	const [failed, setFailed] = useState<string>();
	const said = failed ?? error;
	return {
		set: async (setting: AppSetting) => {
			setFailed(undefined);
			const result = await reached(onSet(setting));
			if (!result.ok) setFailed(result.error);
			return result;
		},
		setFailed,
		alert: said && <p className="error" role="alert">{said}</p>,
	};
}

export function GeneralSection({ appearance, keepAwake, ...rest }: AppSectionProps) {
	const { set, alert } = useSet(rest);
	return (
		<>
			{alert}
			<div className="settings-part">
				<ul aria-label="General">
					<SettingRow name="Appearance">
						<Segmented name="Appearance" options={APPEARANCES} value={appearance} on={() => false} onPick={(value) => set({ name: "appearance", value })} />
					</SettingRow>
					<SettingRow name="Keep the Mac awake" line="While an agent is working. The screen can still turn off, and closing the lid works as usual.">
						<OffOn name="Keep the Mac awake" on={keepAwake} onPick={(value) => set({ name: "keepAwake", value })} />
					</SettingRow>
				</ul>
			</div>
		</>
	);
}

const SWITCHES: readonly { id: NotifySwitch; name: string; line?: string }[] = [
	{ id: "needs", name: "An agent needs you", line: "It asks you something, stops, or waits for your approval." },
	{ id: "ready", name: "A Build is ready to review" },
	{ id: "plan", name: "A plan is ready", line: "Or a planner has replied." },
	{ id: "merged", name: "A merge you ordered is done" },
];

export function NotificationsSection({ quiet, onLink, ...rest }: AppSectionProps & Pick<SettingsProps, "onLink">) {
	const { set, setFailed, alert } = useSet(rest);
	// One save at a time, each on what is saved by then: the setting is all four switches, and a click changes one.
	const queue = useRef<Promise<unknown>>(Promise.resolve());
	const now = useRef(quiet);
	useEffect(() => void (now.current = quiet), [quiet]);
	const pick = (id: NotifySwitch, on: boolean) => (queue.current = queue.current.then(async () => {
		const result = await set({ name: "quiet", value: [...now.current.filter((s) => s !== id), ...(on ? [] : [id])] });
		if (result.ok) now.current = result.settings.quiet;
	}));
	const link = async () => {
		setFailed(undefined);
		const result = await reached(onLink("notifications"));
		if (!result.ok) setFailed(result.error);
	};
	return (
		<>
			{alert}
			<Part title="Tell me when" about="Lokkit sends a macOS notification while you're in another app.">
				<ul>
					{SWITCHES.map(({ id, name, line }) => <SettingRow key={id} name={name} line={line}><OffOn name={name} on={!quiet.includes(id)} onPick={(on) => pick(id, on)} /></SettingRow>)}
				</ul>
				<div className="settings-under">
					<p className="muted">If none show up, macOS may be blocking them.</p>
					<button type="button" className="button button-quiet" aria-label="Open macOS settings for notifications" onClick={() => void link()}>Open macOS settings<Icon name="external-link" size="line" /></button>
				</div>
			</Part>
		</>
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
		<>
			<CommandPart title="Setup command" about="Runs in each new Build worktree, outside any sandbox, before the agent works there. Leave it empty to run nothing."
				help={<><code>LOKKIT_PROJECT</code> is your project's folder.</>} value={read.setupCommand ?? ""} onSave={(command) => api.setSetupCommand(projectKey, command)} />
			<CommandPart title="Test command" about="When you order a merge ahead, Lokkit runs this in the Build's worktree first, outside any sandbox. If it fails, nothing is merged and you're asked. Leave it empty and the agent picks the tests."
				placeholder="npm test" value={read.testCommand ?? ""} onSave={(command) => api.setTestCommand(projectKey, command)} />
		</>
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

interface Editing {
	/** The saved snippet's name and revision; undefined for a new one. */
	saved?: { name: string; revision: string; text: string };
	name: string;
	text: string;
	/** The text a new snippet opened with: leaving it unchanged loses nothing. */
	initial: string;
}

const newSnippet = (text = ""): Editing => ({ name: "", text, initial: text });
const exists = (error: string) => /^A snippet named .+ already exists\.$/.test(error);
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/**
 * The user's snippets: the list, then one snippet in its place. Every change names the revision Lokkit read, and the
 * server refuses a stale one: a change made elsewhere is never overwritten. Snippets are plain text (invariant 10).
 */
export function SnippetsSection({ snippets, initialText, hold }: { snippets: SnippetsApi; initialText?: string; hold: SettingsProps["hold"] }) {
	const [list, setList] = useState<Extract<SnippetListResult, { ok: true }>>();
	const [listError, setListError] = useState<string>();
	const [editing, setEditing] = useState<Editing | undefined>(initialText === undefined ? undefined : newSnippet(initialText));
	const [touched, setTouched] = useState({ name: false, text: false });
	const [nameTaken, setNameTaken] = useState<string>();
	const [error, setError] = useState<string>();
	const [conflict, setConflict] = useState<{ kind: "changed" | "deleted"; name: string }>();
	/** What was about to happen when the unsaved changes stopped it. */
	const [guard, setGuard] = useState<() => void>();
	const [busy, setBusy] = useState(false);
	const [saving, setSaving] = useState(false);
	// The field an editor opens on, or goes to once the button used is gone; any other change leaves the focus alone (L5).
	const [focusOn, setFocusOn] = useState<{ field: "name" | "text" } | undefined>(initialText === undefined ? undefined : { field: "name" });
	/** Set on the way back to the list: the row to focus, or "" for the first. Opening the section leaves the focus where it is. */
	const backTo = useRef<string>(undefined);
	const part = useRef<HTMLDivElement>(null);
	const nameField = useRef<HTMLInputElement>(null);
	const textField = useRef<HTMLTextAreaElement>(null);
	const copy = useRef<HTMLButtonElement>(null);
	const keep = useRef<HTMLButtonElement>(null);
	/** Where the focus was when the question came: Keep Editing gives it back. */
	const guardFrom = useRef<Element | null>(null);
	const ids = useId();

	const dirty = editing !== undefined && (editing.saved
		? cleanName(editing.name) !== editing.saved.name || editing.text !== editing.saved.text
		: editing.name.trim() !== "" || editing.text !== editing.initial);

	const loadList = async (why?: string) => {
		setList(undefined);
		setListError(undefined);
		const result = await snippets.list().catch(() => ({ ok: false as const, error: "Lokkit couldn't list your snippets." }));
		if (result.ok) setList({ ...result, snippets: result.snippets.toSorted(byName) });
		setListError(result.ok ? why : result.error);
	};
	const showList = (row = "") => {
		backTo.current = row;
		edit(undefined);
		void loadList();
	};
	const edit = (next: Editing | undefined, field?: "name" | "text") => {
		setEditing(next);
		if (field) setFocusOn({ field });
		setTouched({ name: false, text: false });
		setNameTaken(undefined);
		setError(undefined);
		setConflict(undefined);
		setGuard(undefined);
	};
	useEffect(() => {
		if (initialText === undefined) void loadList();
	}, []);

	useEffect(() => {
		if (focusOn) (focusOn.field === "name" ? nameField : textField).current?.focus();
	}, [focusOn]);
	useEffect(() => {
		if (!list || backTo.current === undefined) return;
		const find = (selector: string) => part.current?.querySelector<HTMLElement>(selector);
		const row = find(`[data-snippet="${CSS.escape(backTo.current)}"]`) ?? find("[data-snippet]") ?? find("button");
		backTo.current = undefined;
		row?.focus();
	}, [list]);
	useEffect(() => {
		if (guard) keep.current?.focus();
	}, [guard]);

	const leave = (then: () => void) => {
		if (!dirty) return then();
		if (!guard) guardFrom.current = document.activeElement;
		setGuard(() => then);
	};
	const keepEditing = () => {
		setGuard(undefined);
		(guardFrom.current instanceof HTMLElement && guardFrom.current !== document.body ? guardFrom.current : textField.current)?.focus();
	};
	const back = () => leave(() => showList(editing?.saved?.name));
	const escape = () => {
		if (!editing) return false;
		if (guard) keepEditing();
		else if (!busy) back();
		return true;
	};
	useEffect(() => {
		hold.current = { leave, escape };
	});
	useEffect(() => () => void (hold.current = null), []);

	/** One request at a time. While it runs a button does nothing but keeps its focus, so it's never `disabled` (L5). */
	const working = async (work: () => Promise<void>, failed: string) => {
		if (busy) return;
		setBusy(true);
		setError(undefined);
		try {
			await work();
		} catch {
			setError(failed);
		} finally {
			setBusy(false);
		}
	};
	const open = (name: string) => working(async () => {
		const result = await snippets.read(name);
		if (!result.ok) return void await loadList(result.error);
		savedAs(result.name, result.revision, result.text, "name");
	}, "Lokkit couldn't read that snippet.");
	/** The editor now shows a saved snippet: the one just opened, created or saved. */
	const savedAs = (name: string, revision: string, text: string, field?: "name" | "text") => edit({ saved: { name, revision, text }, name, text, initial: text }, field);
	/** A stale save, rename or delete: the file changed or went since it was read. */
	const conflicted = async (name: string) => {
		const now = await snippets.read(name).catch(() => undefined);
		setConflict({ kind: now?.ok ? "changed" : "deleted", name });
	};

	const canSave = editing !== undefined && !busy && nameError(editing.name) === undefined && textError(editing.text) === undefined && (!editing.saved || dirty);
	const save = async (event: FormEvent) => {
		event.preventDefault();
		if (!canSave) return;
		const name = cleanName(editing.name);
		const { text, saved } = editing;
		setSaving(true);
		setNameTaken(undefined);
		await working(async () => {
			const result = saved ? await snippets.save(saved.name, saved.revision, text, name !== saved.name ? name : undefined) : await snippets.create(name, text);
			if (result.ok) savedAs(result.name, result.revision, text);
			else if (result.conflict && saved) await conflicted(saved.name);
			else (exists(result.error) ? setNameTaken : setError)(result.error);
		}, "Lokkit couldn't save the snippet.");
		setSaving(false);
	};
	const reload = () => conflict && working(async () => {
		const result = await snippets.read(conflict.name);
		if (result.ok) return savedAs(result.name, result.revision, result.text, "text");
		// Gone meanwhile: there's nothing to reload, so its button goes too.
		copy.current?.focus();
		setConflict({ kind: "deleted", name: conflict.name });
	}, "Lokkit couldn't read that snippet.");
	// Your text as a new snippet, "<name> copy", "<name> copy 2"…: never over another file.
	const saveCopy = () => conflict && editing && working(async () => {
		const listed = await snippets.list();
		const taken = new Set(listed.ok ? listed.snippets.map((s) => s.name) : []);
		for (let tries = 0; tries < 20; tries++) {
			const name = copyName(conflict.name, taken);
			const result = await snippets.create(name, editing.text);
			if (result.ok) return savedAs(result.name, result.revision, editing.text, "text");
			if (!exists(result.error)) return setError(result.error);
			taken.add(name);
		}
		setError("Lokkit couldn't find a free name for the copy.");
	}, "Lokkit couldn't save the copy.");
	// Confirmed natively, at the revision shown; a Cancel changes nothing.
	const remove = () => editing?.saved && working(async () => {
		const { name, revision } = editing.saved!;
		const result = await snippets.remove(name, revision);
		if (result.ok) showList();
		else if (result.conflict) await conflicted(name);
		else if (!result.canceled) setError(result.error);
	}, "Lokkit couldn't delete the snippet.");
	const reveal = async () => {
		const result = await snippets.reveal().catch(() => ({ ok: false as const, error: "Finder couldn't open the snippets folder." }));
		setListError(result.ok ? undefined : result.error);
	};
	const off = { "aria-disabled": busy || undefined };

	if (!editing) return (
		<div className="settings-column" ref={part} aria-busy={(!list && !listError) || undefined}>
			{(listError ?? error) && <p className="error" role="alert">{listError ?? error}</p>}
			<Part title="Your snippets" about="Short texts you can insert from / in any message." action={
				<button type="button" className="button" {...off} onClick={() => !busy && edit(newSnippet(), "name")}><Icon name="plus" size="line" />New snippet</button>
			}>
				{!list ? !listError && <p className="muted" role="status">Loading…</p>
					: list.snippets.length === 0 ? <div className="settings-empty"><p>{SNIPPETS_EMPTY}</p></div>
					: (
						<ul>
							{list.snippets.map((item) => (
								<li key={item.name} className="settings-open">
									<button type="button" className="settings-row" data-snippet={item.name} {...off} onClick={() => void open(item.name)}>
										<span className="settings-row-name"><span title={item.name}>{item.name}</span><span className="visually-hidden">, </span><span>{item.start}</span></span>
										<Icon name="chevron-right" />
									</button>
								</li>
							))}
						</ul>
					)}
				{list && (
					<div className="settings-folder">
						<code>{list.folder}</code>
						<button type="button" className="button button-quiet" onClick={() => void reveal()}>Show in Finder</button>
					</div>
				)}
			</Part>
			{list && list.skipped.length > 0 && (
				<Part title="Not loaded">
					<ul>{list.skipped.map((skip) => <li key={skip.file} className="settings-row"><div className="settings-row-name"><p title={skip.file}>{skip.file}</p><p className="settings-row-line">{skip.reason}</p></div></li>)}</ul>
				</Part>
			)}
		</div>
	);

	const nameProblem = (touched.name || editing.saved ? nameError(editing.name) : undefined) ?? nameTaken;
	const textProblem = touched.text || editing.saved || editing.text !== "" ? textError(editing.text) : undefined;
	return (
		<form className="settings-snippet" aria-label={editing.saved?.name ?? "New snippet"} aria-busy={saving || undefined} onSubmit={(event) => void save(event)}>
			<button type="button" className="button button-quiet settings-back" {...off} onClick={() => !busy && back()}>All snippets</button>
			{conflict && (
				<div className="dialog-warning snippets-conflict" role="alert">
					<p>{conflict.kind === "changed" ? changedOutside(conflict.name) : deletedOutside(conflict.name)}</p>
					<div className="snippets-conflict-actions">
						{conflict.kind === "changed" && <button type="button" className="button" {...off} onClick={() => void reload()}>Reload</button>}
						<button ref={copy} type="button" className="button" {...off} onClick={() => void saveCopy()}>Save a Copy</button>
					</div>
				</div>
			)}
			<label className="dialog-field">
				Name
				<input ref={nameField} type="text" name="snippetName" autoComplete="off" className="dialog-input" value={editing.name} readOnly={busy} spellCheck={false} autoCapitalize="off" autoCorrect="off"
					aria-invalid={nameProblem ? true : undefined} aria-describedby={nameProblem ? `${ids}-help ${ids}-name` : `${ids}-help`}
					onChange={(event) => {
						setEditing({ ...editing, name: event.target.value });
						setTouched((t) => ({ ...t, name: true }));
						setNameTaken(undefined);
					}} />
				<span id={`${ids}-help`}>{SNIPPET_HELP}</span>
			</label>
			{nameProblem && <p id={`${ids}-name`} className="error">{nameProblem}</p>}
			<label className="dialog-field">
				Text
				<textarea ref={textField} name="snippetText" rows={8} autoComplete="off" className="dialog-input" value={editing.text} readOnly={busy}
					aria-invalid={textProblem ? true : undefined} aria-describedby={textProblem ? `${ids}-text` : undefined}
					onChange={(event) => {
						setEditing({ ...editing, text: event.target.value });
						setTouched((t) => ({ ...t, text: true }));
					}} />
			</label>
			{textProblem && <p id={`${ids}-text`} className="error">{textProblem}</p>}
			{error && <p className="error" role="alert">{error}</p>}
			{guard ? (
				<div className="settings-actions">
					<p role="alert">{discardQuestion(editing.saved?.name ?? (cleanName(editing.name) || "this snippet"))}</p>
					<button ref={keep} type="button" className="button" onClick={keepEditing}>Keep Editing</button>
					<button type="button" className="button" onClick={() => {
						setGuard(undefined);
						guard();
					}}>Discard</button>
				</div>
			) : (
				<div className="settings-actions">
					<button type="submit" className="button button-primary" aria-disabled={!canSave} aria-busy={saving || undefined}>{saving ? "Saving…" : "Save"}</button>
					{editing.saved && <button type="button" className="button button-danger" {...off} onClick={() => void remove()}>Delete…</button>}
				</div>
			)}
		</form>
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

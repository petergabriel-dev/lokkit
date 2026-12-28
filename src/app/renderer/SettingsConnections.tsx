import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { ActionResult, AppSettingsView, Cli, ConnectionScope, McpServerRow, McpServersResult, ServerInput, ServerSaveResult } from "../main/policy.ts";
import { Icon, IconButton } from "./Icon.tsx";
import { Part, reached, Segmented, type ProjectSettingsApi } from "./Settings.tsx";

/** Where Lokkit found a server. */
const FROM: Readonly<Record<string, string>> = { claude: "Claude Code", codex: "Codex", "claude,codex": "Claude Code and Codex" };
export const foundIn = (clis: readonly Cli[]): string => FROM[[...clis].sort().join()] ?? "";

const SCOPES = [{ value: "off", label: "Off" }, { value: "one", label: "This project" }, { value: "all", label: "All projects" }] as const satisfies readonly { value: ConnectionScope; label: string }[];
const isOn = (scope: ConnectionScope) => scope !== "off";
const SAID: Readonly<Record<ConnectionScope, string>> = { off: "is off", one: "is on in this project", all: "is on in all projects" };
const names = new Intl.ListFormat("en-GB");

export interface ConnectionsProps {
	projectKey: string;
	/** The project's name, for the form's "Turn it on for". */
	project: string;
	api: ProjectSettingsApi;
	/** A new object each time something is saved, in any tab: the servers are read again. */
	saved?: AppSettingsView | undefined;
}

/** Connections (Settings.md): the MCP servers one project's sessions may use. */
export function ConnectionsSection({ projectKey, project, api, saved }: ConnectionsProps) {
	const [read, setRead] = useState<McpServersResult>();
	const [again, setAgain] = useState(0);
	useEffect(() => {
		let shown = true;
		// The rows stay while they are read again, and when that fails.
		void reached(api.getConnections(projectKey)).then((result) => shown && setRead((now) => (!result.ok && now?.ok ? now : result)));
		return () => void (shown = false);
	}, [projectKey, saved, again]);
	const after = <R extends { ok: boolean; canceled?: true }>(result: R): R => {
		// Refused, maybe because something changed meanwhile: the rows show what is there now.
		if (!result.ok && !result.canceled) setAgain((n) => n + 1);
		return result;
	};
	return (
		<Servers project={project} read={read}
			onAgain={() => {
				setRead(undefined);
				setAgain((n) => n + 1);
			}}
			onSwitch={async (name, scope) => {
				const result = after(await reached(api.setConnection(projectKey, name, scope)));
				if (result.ok) setRead((now) => (now?.ok ? { ...now, servers: now.servers.map((s) => (s.name === name ? { ...s, scope: result.scope } : s)) } : now));
				return result;
			}}
			onSave={async (server) => after(await reached(api.saveServer(projectKey, server)))}
			onRemove={async (name) => after(await reached(api.removeServer(projectKey, name)))} />
	);
}

export interface ServersProps {
	project: string;
	/** Undefined while loading. */
	read: ActionResult<{ servers: McpServerRow[] }> | undefined;
	onAgain(): void;
	/** Lokkit asks before it saves something wider, and before it removes one. */
	onSwitch(name: string, scope: ConnectionScope): ReturnType<ProjectSettingsApi["setConnection"]>;
	onSave(server: ServerInput): Promise<ServerSaveResult>;
	onRemove(name: string): ReturnType<ProjectSettingsApi["removeServer"]>;
}

export function Servers({ project, read, onAgain, onSwitch, onSave, onRemove }: ServersProps) {
	const [error, setError] = useState<string>();
	const [said, setSaid] = useState("");
	/** The server the open form edits: null adds one. */
	const [form, setForm] = useState<McpServerRow | null>();
	const add = useRef<HTMLButtonElement>(null);
	const last = useRef<Element | null>(null);
	const servers = read?.ok ? read.servers : [];
	// What had the focus went with its row, removed or renamed: the focus stays in the section.
	useLayoutEffect(() => {
		if (last.current && !last.current.isConnected && document.activeElement === document.body) add.current?.focus();
	}, [read]);
	const act = async (work: Promise<{ ok: true } | { ok: false; error: string; canceled?: true }>, done: string) => {
		setError(undefined);
		const result = await work;
		if (result.ok) setSaid(done);
		else if (!result.canceled) setError(result.error);
	};
	const pick = (name: string, scope: ConnectionScope) => act(onSwitch(name, scope), `${name} ${SAID[scope]}.`);
	return (
		<>
			{error && <p className="error" role="alert">{error}</p>}
			<Part title="MCP servers" about="They run in conversations, planners and Builds, outside the agent's sandbox, with your permissions."
				action={<button type="button" className="button" ref={add} onClick={() => setForm(null)}><Icon name="plus" size="line" />Add server…</button>}>
				{!read ? <p className="muted" role="status">Loading servers…</p>
					: !read.ok ? <div className="settings-empty"><p className="error" role="alert">{read.error}</p><button type="button" className="button" onClick={onAgain}>Try again</button></div>
					: !servers.length ? <div className="settings-empty"><p>No MCP servers yet. The ones you set up in Claude Code or Codex show here too.</p></div>
					: <ul className="servers" onFocus={(event) => void (last.current = event.target)}>
						{servers.map((server) => <ServerRow key={server.name} server={server} onPick={(scope) => pick(server.name, scope)} onEdit={() => setForm(server)} onRemove={() => void act(onRemove(server.name), `Removed ${server.name}.`)} />)}
					</ul>}
			</Part>
			<p className="muted">Changes apply from your next message. All projects includes ones you open later.</p>
			<p className="visually-hidden" role="status">{said}</p>
			{form !== undefined && (
				<ServerForm {...(form ? { server: form } : {})} project={project} taken={servers.map((s) => s.name)} fallback={add}
					onSave={async (server) => {
						const result = await onSave(server);
						if (result.ok) {
							setError(undefined);
							setSaid(`${form ? "Saved" : "Added"} ${result.name}.`);
							setForm(undefined);
						}
						return result;
					}}
					onCancel={() => setForm(undefined)} />
			)}
		</>
	);
}

const TROUBLE = { start: "Didn't start. Lokkit tries again with your next message.", key: "Lokkit can't read this server's key. Edit it to enter it again." } as const;

function ServerRow({ server, onPick, onEdit, onRemove }: { server: McpServerRow; onPick(scope: ConnectionScope): Promise<void>; onEdit(): void; onRemove(): void }) {
	const { name, scope, clis, command, gone, own, trouble, alsoOn } = server;
	return (
		<li className="settings-row">
			<div className="settings-row-name">
				<p title={name} translate="no">{name}</p>
				{trouble && <p className="settings-row-line" data-trouble>{TROUBLE[trouble]}</p>}
				{alsoOn.length > 0 && <p className="settings-row-line">Also on in <span translate="no">{names.format(alsoOn)}</span></p>}
				{/* On, but in neither agent's settings now: it can only be turned off. */}
				{gone ? <p className="settings-row-line">Not in your Claude Code or Codex settings now.</p>
					: <p className="settings-row-line"><span>{own ? "Added here" : `From ${foundIn(clis)}`}</span> <code title={command} translate="no">{command}</code></p>}
			</div>
			<Segmented<ConnectionScope> name={name} options={gone ? SCOPES.filter((s) => s.value === "off" || s.value === scope) : SCOPES} value={scope} on={isOn} asks onPick={onPick} />
			{own ? (
				<RowMenu name={name}>
					<button type="button" role="menuitem" tabIndex={-1} onClick={onEdit}>Edit…</button>
					<button type="button" role="menuitem" tabIndex={-1} data-danger onClick={onRemove}>Remove…</button>
				</RowMenu>
			) : !gone && <RowMenu name={name} note={`Lokkit found it in ${foundIn(clis)}'s settings. Edit or remove it there.`} />}
		</li>
	);
}

/** A row's "…": a float pane in the top layer, so Escape and a click outside close only it, and the focus goes back to the button. */
function RowMenu({ name, note, children }: { name: string; /** All it says, when nothing can be done here: no menu without an item. */ note?: string; children?: ReactNode }) {
	const id = useId();
	const pane = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const items = () => [...pane.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
	const onKey = (event: KeyboardEvent) => {
		const all = items(), at = all.indexOf(document.activeElement as HTMLElement);
		const next = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[event.key];
		if (next === undefined && event.key !== "Tab") return;
		event.preventDefault();
		if (next === undefined) pane.current!.hidePopover();
		else all[next]?.focus();
	};
	return (
		<>
			<IconButton icon="ellipsis" name={`More for ${name}`} tip="More" popoverTarget={id} aria-haspopup={!note ? "menu" : "dialog"} aria-expanded={open} />
			<div ref={pane} id={id} popover="auto" className="worker-more row-menu" data-wide={note ? true : undefined} role={!note ? "menu" : "dialog"} aria-label={`More for ${name}`} tabIndex={-1} onKeyDown={onKey}
				onClick={(event) => (event.target as Element).closest("button") && pane.current!.hidePopover()}
				onToggle={(event) => {
					setOpen(event.newState === "open");
					if (event.newState === "open") (items()[0] ?? pane.current!).focus();
				}}>
				{note ? <p className="muted">{note}</p> : children}
			</div>
		</>
	);
}

/** What's wrong with a name as it is typed; the server process checks it again, with everything else. */
export function serverNameError(name: string, taken: readonly string[]): string | undefined {
	if (!name) return undefined;
	if (name === "lokkit") return "Lokkit uses this name itself.";
	if (!/^[A-Za-z0-9_-]+$/.test(name)) return "Use letters, numbers, dashes and underscores.";
	if (name.length > 64) return "A name is at most 64 characters.";
	return taken.includes(name) ? `There's already a server named ${name}.` : undefined;
}

const KINDS = [{ value: "mac", label: "Runs on this Mac" }, { value: "web", label: "At a web address" }] as const;
const KEPT = "Saved. Leave empty to keep it.";

export interface ServerFormProps {
	/** The server it edits; without one it adds a server. */
	server?: McpServerRow;
	project: string;
	/** The names in use. */
	taken: readonly string[];
	/** Where the focus goes when what opened the form is gone. */
	fallback: RefObject<HTMLElement | null>;
	/** Closes the form when it is saved; a refusal keeps it, with what was typed. */
	onSave(server: ServerInput): Promise<ServerSaveResult>;
	onCancel(): void;
}

/**
 * Adds a server, or edits one added here (Settings.md "The server form"). Typed keys are in this component alone, so they
 * go when it closes; a saved one never reaches the page.
 */
export function ServerForm({ server, project, taken, fallback, onSave, onCancel }: ServerFormProps) {
	const own = server?.own;
	const dialog = useRef<HTMLDialogElement>(null);
	const first = useRef<HTMLInputElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const nextRow = useRef(own?.variables.length ?? 0);
	const ids = useId();
	const [kind, setKind] = useState<"mac" | "web">(own?.web ? "web" : "mac");
	const [name, setName] = useState(server?.name ?? "");
	const [command, setCommand] = useState(own && !own.web ? server.command : "");
	const [variables, setVariables] = useState(() => (own?.variables ?? []).map((v, id) => ({ id, name: v.name, value: "" })));
	const [url, setUrl] = useState(own?.web ? server!.command : "");
	const [token, setToken] = useState("");
	const [scope, setScope] = useState<ConnectionScope>(server?.scope ?? "one");
	const [saving, setSaving] = useState(false);
	const [refusal, setRefusal] = useState<Extract<ServerSaveResult, { ok: false }>>();
	useEffect(() => {
		const opener = document.activeElement as HTMLElement | null;
		if (!dialog.current?.open) dialog.current?.showModal();
		first.current?.focus();
		return () => (opener?.isConnected && opener !== document.body ? opener : fallback.current)?.focus();
	}, []);
	// A refused save puts the focus in the field it is about.
	useEffect(() => {
		if (refusal) dialog.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
	}, [refusal]);
	const web = kind === "web";
	const nameError = serverNameError(name, taken.filter((n) => n !== server?.name));
	const ready = name !== "" && !nameError && (web ? url : command).trim() !== "";
	const wrong = (field: string, index?: number) => (refusal?.field === field && refusal.index === index ? refusal.error : undefined);
	const typed = <T,>(set: (value: T) => void) => (value: T) => {
		setRefusal(undefined);
		set(value);
	};
	const setVariable = (id: number, change: { name?: string; value?: string }) => typed(setVariables)(variables.map((v) => (v.id === id ? { ...v, ...change } : v)));
	const drop = (id: number) => {
		typed(setVariables)(variables.filter((v) => v.id !== id));
		list.current?.querySelector<HTMLElement>(":scope > button")?.focus();
	};
	const full = variables.length >= 32;
	const addVariable = () => setVariables([...variables, { id: nextRow.current++, name: "", value: "" }]);
	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (!ready || saving) return;
		setSaving(true);
		setRefusal(undefined);
		// A row left empty says nothing.
		const sent = variables.filter((v) => v.name || v.value);
		const result = await onSave({ was: server?.name ?? null, name, scope, ...(web ? { url: url.trim(), token } : { command: command.trim(), variables: sent.map((v) => ({ name: v.name, value: v.value })) }) });
		setSaving(false);
		if (!result.ok && !result.canceled) setRefusal({ ...result, ...(result.index !== undefined ? { index: variables.indexOf(sent[result.index]!) } : {}) });
	};
	/** A field's attributes, with the error under it when it has one. */
	const field = (id: string, error: string | undefined) => ({ readOnly: saving, spellCheck: false, autoComplete: "off", autoCapitalize: "off", autoCorrect: "off", ...(error ? { "aria-invalid": true, "aria-describedby": `${ids}-${id}` } : {}) });
	const under = (id: string, error: string | undefined) => error && <p id={`${ids}-${id}`} className="error" role="alert">{error}</p>;
	const saved = (variable: string) => server?.trouble !== "key" && own?.variables.some((v) => v.name === variable && v.hasValue);
	const nameSaid = nameError ?? wrong("name");
	const shown = ["name", ...(web ? ["url", "token"] : ["command"])].includes(refusal?.field ?? "") || (!web && refusal?.field === "variables" && refusal.index !== undefined);
	return (
		<dialog ref={dialog} className="dialog server-form" aria-labelledby={`${ids}-title`} aria-busy={saving || undefined}
			onCancel={(event) => {
				event.preventDefault();
				if (!saving) onCancel();
			}}
			onClose={() => {
				// Chromium closes a dialog itself at a repeated Escape, whatever onCancel says. While saving, it comes back.
				if (!dialog.current || dialog.current.open) return;
				dialog.current.showModal();
				first.current?.focus();
			}}>
			<form onSubmit={(event) => void submit(event)}>
				<div className="server-fields">
					<h2 id={`${ids}-title`} className="dialog-title">{server ? `Edit ${server.name}` : "Add an MCP server"}</h2>
					<Segmented<"mac" | "web"> name="Kind of server" options={KINDS} value={kind} on={() => false} disabled={saving} onPick={typed(setKind)} />
					<label className="dialog-field">Name<input ref={first} className="dialog-input server-name" value={name} placeholder="chrome-devtools" aria-required {...field("name", nameSaid)} onChange={(event) => typed(setName)(event.target.value)} /></label>
					{under("name", nameSaid)}
					{web ? (
						<>
							<label className="dialog-field">Address<input className="dialog-input" value={url} placeholder="https://" aria-required {...field("url", wrong("url"))} onChange={(event) => typed(setUrl)(event.target.value)} /></label>
							{under("url", wrong("url"))}
							<label className="dialog-field">Access token, if it needs one<input type="password" className="dialog-input" value={token} placeholder={own?.hasToken && server?.trouble !== "key" ? KEPT : undefined} {...field("token", wrong("token"))} onChange={(event) => typed(setToken)(event.target.value)} /></label>
							{under("token", wrong("token"))}
						</>
					) : (
						<>
							<label className="dialog-field">Command<input className="dialog-input" value={command} placeholder="npx chrome-devtools-mcp@latest" aria-required {...field("command", wrong("command"))} onChange={(event) => typed(setCommand)(event.target.value)} /></label>
							{under("command", wrong("command"))}
							<div className="server-group" role="group" aria-labelledby={`${ids}-variables`} ref={list}>
								<p id={`${ids}-variables`} className="server-label">Keys and other variables</p>
								{variables.map((v, i) => {
									const error = wrong("variables", i);
									return (
										<div key={v.id} className="server-variable">
											<input autoFocus className="dialog-input" aria-label="Variable name" placeholder="API_KEY" value={v.name} {...field(`variable-${v.id}`, error)} onChange={(event) => setVariable(v.id, { name: event.target.value })} />
											<input type="password" className="dialog-input" aria-label="Value" placeholder={saved(v.name) ? KEPT : "Value"} value={v.value} {...field(`variable-${v.id}`, error)} onChange={(event) => setVariable(v.id, { value: event.target.value })} />
											<IconButton icon="x" name="Remove variable" aria-disabled={saving || undefined} onClick={() => !saving && drop(v.id)} />
											{under(`variable-${v.id}`, error)}
										</div>
									);
								})}
								<button type="button" className="button button-quiet" aria-disabled={saving || full || undefined} onClick={() => !saving && !full && addVariable()}><Icon name="plus" size="line" />Add a variable</button>
							</div>
						</>
					)}
					<div className="server-group">
						<p className="server-label" aria-hidden="true">Turn it on for</p>
						<Segmented<ConnectionScope> name="Turn it on for" value={scope} on={() => false} disabled={saving} onPick={typed(setScope)}
							options={[...(server?.scope === "off" ? [{ value: "off" as const, label: "Off" }] : []), { value: "one", label: project }, { value: "all", label: "All projects" }]} />
					</div>
					<p className="muted">Lokkit encrypts keys and tokens on this Mac and doesn't show them in the chat.</p>
				</div>
				<div className="server-foot">
					{refusal && !shown && <p className="error" role="alert">{refusal.error}</p>}
					<div className="dialog-actions">
						<button type="button" className="button" aria-disabled={saving || undefined} onClick={() => !saving && onCancel()}>Cancel</button>
						<button type="submit" className="button button-primary" disabled={!ready} aria-disabled={saving || undefined} aria-busy={saving || undefined}>{saving ? "Saving…" : server ? "Save…" : "Add…"}</button>
					</div>
				</div>
			</form>
		</dialog>
	);
}

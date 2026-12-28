import { useEffect, useState, type ReactNode } from "react";
import type { Cli, ConnectionScope, McpServersResult, McpServerView } from "../main/policy.ts";
import { Part, reached, Segmented, type ProjectSettingsApi } from "./Settings.tsx";

/** Where Lokkit found a server. */
const FROM: Readonly<Record<string, string>> = { claude: "From Claude Code", codex: "From Codex", "claude,codex": "From Claude Code and Codex" };
export const foundIn = (clis: readonly Cli[]): string => FROM[[...clis].sort().join()] ?? "";

const SCOPES = [{ value: "off", label: "Off" }, { value: "one", label: "This project" }] as const satisfies readonly { value: ConnectionScope; label: string }[];

/** Connections (Settings.md): the MCP servers one project's sessions may use. */
export function ConnectionsSection({ projectKey, api }: { projectKey: string; api: ProjectSettingsApi }) {
	const [read, setRead] = useState<McpServersResult>();
	const [tries, setTries] = useState(0);
	useEffect(() => {
		let shown = true;
		setRead(undefined);
		void reached(api.getConnections(projectKey)).then((result) => shown && setRead(result));
		return () => void (shown = false);
	}, [projectKey, tries]);
	return (
		<Servers key={tries} read={read} onAgain={() => setTries((n) => n + 1)} onSwitch={(name, scope) => reached(api.setConnection(projectKey, name, scope))} />
	);
}

export interface ServersProps {
	/** Undefined while loading. */
	read: McpServersResult | undefined;
	onAgain(): void;
	/** Lokkit asks before it saves. */
	onSwitch(name: string, scope: ConnectionScope): ReturnType<ProjectSettingsApi["setConnection"]>;
}

export function Servers({ read, onAgain, onSwitch }: ServersProps) {
	const [saved, setSaved] = useState<readonly string[]>();
	const [error, setError] = useState<string>();
	const [said, setSaid] = useState("");
	const allowed = saved ?? (read?.ok ? read.allowed : []);
	const pick = async (name: string, scope: ConnectionScope) => {
		setError(undefined);
		const result = await onSwitch(name, scope);
		if (result.ok) {
			setSaved(result.mcpAllowlist);
			setSaid(scope === "off" ? `${name} is off.` : `${name} is on in this project.`);
		} else if (!result.canceled) setError(result.error);
	};
	return (
		<>
			{error && <p className="error" role="alert">{error}</p>}
			<Part title="MCP servers" about="They run in conversations, planners and Builds, outside the agent's sandbox, with your permissions.">
				{!read ? <p className="muted" role="status">Loading servers…</p>
					: !read.ok ? <div className="settings-empty"><p className="error" role="alert">{read.error}</p><button type="button" className="button" onClick={onAgain}>Try again</button></div>
					: <ServerList servers={read.servers} missing={read.allowed.filter((name) => !read.servers.some((s) => s.name === name))} allowed={allowed} onPick={pick} />}
			</Part>
			<p className="muted">Changes apply to conversations, planners and Builds you start next.</p>
			<p className="visually-hidden" role="status">{said}</p>
		</>
	);
}

function ServerList({ servers, missing, allowed, onPick }: { servers: readonly McpServerView[]; missing: readonly string[]; allowed: readonly string[]; onPick(name: string, scope: ConnectionScope): Promise<void> }) {
	if (!servers.length && !missing.length) return <div className="settings-empty"><p>No MCP servers yet. The ones you set up in Claude Code or Codex show here too.</p></div>;
	const row = (name: string, line: ReactNode, options: readonly (typeof SCOPES)[number][]) => (
		<li key={name} className="settings-row">
			<div className="settings-row-name">
				<p title={name} translate="no">{name}</p>
				{line}
			</div>
			<Segmented<ConnectionScope> name={name} options={options} value={allowed.includes(name) ? "one" : "off"} on={(scope) => scope !== "off"} asks onPick={(scope) => onPick(name, scope)} />
		</li>
	);
	return (
		<ul>
			{servers.map((s) => row(s.name, <p className="settings-row-line"><span>{foundIn(s.clis)}</span> <code title={s.command} translate="no">{s.command}</code></p>, SCOPES))}
			{/* On, but in neither agent's settings now: it can only be turned off. */}
			{missing.map((name) => row(name, <p className="settings-row-line">Not in your Claude Code or Codex settings now.</p>, allowed.includes(name) ? SCOPES : SCOPES.slice(0, 1)))}
		</ul>
	);
}

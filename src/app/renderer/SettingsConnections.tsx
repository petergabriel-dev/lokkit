import { useEffect, useState } from "react";
import type { Cli, ConnectionScope, McpServerRow, McpServersResult } from "../main/policy.ts";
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
	const [saved, setSaved] = useState<Readonly<Record<string, ConnectionScope>>>({});
	const [error, setError] = useState<string>();
	const [said, setSaid] = useState("");
	const pick = async (name: string, scope: ConnectionScope) => {
		setError(undefined);
		const result = await onSwitch(name, scope);
		if (result.ok) {
			setSaved((now) => ({ ...now, [name]: result.scope }));
			setSaid(scope === "off" ? `${name} is off.` : `${name} is on in this project.`);
		} else if (!result.canceled) setError(result.error);
	};
	return (
		<>
			{error && <p className="error" role="alert">{error}</p>}
			<Part title="MCP servers" about="They run in conversations, planners and Builds, outside the agent's sandbox, with your permissions.">
				{!read ? <p className="muted" role="status">Loading servers…</p>
					: !read.ok ? <div className="settings-empty"><p className="error" role="alert">{read.error}</p><button type="button" className="button" onClick={onAgain}>Try again</button></div>
					: <ServerList servers={read.servers.map((s) => ({ ...s, scope: saved[s.name] ?? s.scope }))} onPick={pick} />}
			</Part>
			<p className="muted">Changes apply to conversations, planners and Builds you start next.</p>
			<p className="visually-hidden" role="status">{said}</p>
		</>
	);
}

function ServerList({ servers, onPick }: { servers: readonly McpServerRow[]; onPick(name: string, scope: ConnectionScope): Promise<void> }) {
	if (!servers.length) return <div className="settings-empty"><p>No MCP servers yet. The ones you set up in Claude Code or Codex show here too.</p></div>;
	return (
		<ul>
			{servers.map(({ name, scope, clis, command, gone }) => (
				<li key={name} className="settings-row">
					<div className="settings-row-name">
						<p title={name} translate="no">{name}</p>
						{/* On, but in neither agent's settings now: it can only be turned off. */}
						{gone ? <p className="settings-row-line">Not in your Claude Code or Codex settings now.</p>
							: <p className="settings-row-line"><span>{foundIn(clis)}</span> <code title={command} translate="no">{command}</code></p>}
					</div>
					<Segmented<ConnectionScope> name={name} options={gone && scope === "off" ? SCOPES.slice(0, 1) : SCOPES} value={scope} on={(s) => s !== "off"} asks onPick={(s) => onPick(name, s)} />
				</li>
			))}
		</ul>
	);
}

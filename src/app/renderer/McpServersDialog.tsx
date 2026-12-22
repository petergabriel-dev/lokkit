import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Cli, McpServerView } from "../main/policy.ts";

interface Props {
	open: boolean;
	/** The user's MCP servers from the main process: names, CLIs and commands only. Undefined while loading. */
	servers: McpServerView[] | undefined;
	/** The project's allowlist. */
	allowed: string[];
	/** Why loading or the last save failed. */
	error?: string;
	/** Sends the ticked names. The main process asks the user to confirm before anything is saved (invariant 10). */
	onSave(names: string[]): Promise<void> | void;
	onClose(): void;
}

const CLI_NAMES: Readonly<Record<Cli, string>> = { claude: "Claude Code", codex: "Codex" };
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((name) => b.includes(name));

// The project's MCP allowlist (row 43), on the native <dialog>: showModal() traps focus, Esc cancels,
// and focus returns to where it was when it closes.
export function McpServersDialog({ open, servers, allowed, error, onSave, onClose }: Props) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [picked, setPicked] = useState<string[]>(allowed);
	const [saving, setSaving] = useState(false);
	const heading = useId();

	useEffect(() => {
		const element = dialog.current;
		if (!element) return;
		if (open && !element.open) element.showModal();
		else if (!open && element.open) element.close();
	}, [open]);
	// The ticks start from the saved list each time it arrives; a cancelled confirmation keeps them as ticked.
	useEffect(() => setPicked(allowed), [allowed]);

	const unchanged = same(picked, allowed);
	const toggle = (name: string, on: boolean) => setPicked((names) => (on ? [...names, name] : names.filter((n) => n !== name)));
	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (unchanged || saving || servers === undefined) return;
		setSaving(true);
		try {
			// ponytail: an allowlisted name no longer in the user's settings isn't listed, and stays saved.
			await onSave(picked);
		} finally {
			setSaving(false);
		}
	};

	return (
		<dialog ref={dialog} className="dialog" aria-labelledby={heading} onCancel={(event) => {
			// Esc: the parent closes it, so `open` stays the one source of truth.
			event.preventDefault();
			onClose();
		}}>
			<form className="dialog-form" onSubmit={(event) => void submit(event)}>
				<h2 id={heading} className="dialog-title">MCP servers for this project</h2>
				<p className="dialog-warning">
					Servers you tick run outside the agent's sandbox with your permissions, in conversations, planners and Builds, and can write wherever you can.
				</p>
				{servers === undefined ? <p className="muted dialog-help" role="status">Loading servers…</p>
					: servers.length > 0 ? (
						<fieldset className="mcp-list">
							<legend className="visually-hidden">MCP servers</legend>
							{servers.map((server) => (
								<label key={server.name} className="mcp-row">
									<input type="checkbox" checked={picked.includes(server.name)} disabled={saving} onChange={(event) => toggle(server.name, event.target.checked)} />
									<span className="mcp-name" title={server.name} translate="no">{server.name}</span>
									<span className="mcp-clis muted">{server.clis.map((cli) => CLI_NAMES[cli]).join(", ")}</span>
									<span className="mcp-command muted" title={server.command} translate="no">{server.command}</span>
								</label>
							))}
						</fieldset>
					) : !error && <p className="muted dialog-help">No MCP servers in your Claude Code or Codex user settings.</p>}
				{error && <p className="error" role="alert">{error}</p>}
				<div className="dialog-actions">
					<button type="button" className="button button-small" onClick={onClose}>Cancel</button>
					<button type="submit" className="button button-small" disabled={unchanged || saving || servers === undefined} aria-busy={saving}>{saving ? "Saving…" : "Save"}</button>
				</div>
			</form>
		</dialog>
	);
}

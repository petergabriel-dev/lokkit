import { useEffect, useId, useRef, useState, type FormEvent } from "react";

interface Props {
	open: boolean;
	/** The saved command, or "" when there is none. */
	value: string;
	/** Why the last save was refused. */
	error?: string;
	/** Sends the request. The main process asks the user to confirm before anything is saved (invariant 10). */
	onSave(command: string): Promise<void> | void;
	onClose(): void;
}

const MAX_COMMAND = 2000;

// The project's Build setup command, on the native <dialog>: showModal() traps focus, Esc cancels,
// and focus returns to where it was when it closes.
export function SetupCommandDialog({ open, value, error, onSave, onClose }: Props) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [command, setCommand] = useState(value);
	const [saving, setSaving] = useState(false);
	const heading = useId();
	const help = useId();

	useEffect(() => {
		const element = dialog.current;
		if (!element) return;
		if (open && !element.open) {
			setCommand(value);
			element.showModal();
		} else if (!open && element.open) {
			element.close();
		}
		// Only `open` opens or closes it: a state push while it's open must not reset the field.
	}, [open]);

	const unchanged = command.trim() === value.trim();
	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (unchanged || saving) return;
		setSaving(true);
		try {
			await onSave(command.trim());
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
				<h2 id={heading} className="dialog-title">Build setup command</h2>
				<label className="dialog-field">
					<span>Command</span>
					<input type="text" className="dialog-input" value={command} maxLength={MAX_COMMAND} spellCheck={false} autoCapitalize="off" autoCorrect="off"
						aria-describedby={help} onChange={(event) => setCommand(event.target.value)} />
				</label>
				<p id={help} className="muted dialog-help">
					Runs in each new Build or scratch worktree, outside any sandbox. LOKKIT_PROJECT is your project's folder. Leave it empty to run no command.
				</p>
				{error && <p className="error" role="alert">{error}</p>}
				<div className="dialog-actions">
					<button type="button" className="button button-small" onClick={onClose}>Cancel</button>
					<button type="submit" className="button button-small" disabled={unchanged || saving} aria-busy={saving}>{saving ? "Saving…" : "Save"}</button>
				</div>
			</form>
		</dialog>
	);
}

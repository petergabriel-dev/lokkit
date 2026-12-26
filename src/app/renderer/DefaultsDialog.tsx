// The project's defaults (M9a, docs/design/components/DefaultsDialog.md): the agent, model and effort
// a new conversation starts with, and those a planner starts with when a conversation hands off. On SetupCommandDialog's native
// <dialog>: showModal() traps focus, Esc cancels, and focus returns to where it was when it closes.
// Every label is Lokkit's: agent names, "Not set", "Default model", "Default effort", and model labels
// from Lokkit's saved lists. No native confirmation: a default grants nothing, and every start checks it.
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Cli } from "../main/policy.ts";
import type { ModelLists } from "../main/proposals.ts";
import { agentOption, AWAY_MINUTES, CLIS, isAwayMinutes } from "./labels.ts";

export type Choice = { cli: Cli; model?: string; effort?: string };
/** M9c: `awayMinutes` is the project's away time; unset means 5. */
export type DefaultsValue = { home?: Choice; planner?: Choice; awayMinutes?: number };

export const AWAY_ERROR = "Enter a whole number of minutes from 1 to 240.";
export const AWAY_HELP = "After Lokkit has been in the background this long and something changed, a conversation gathers open work under What now? and suggests what's next. 1 to 240; 5 if empty.";

/** M9c: the Away time field's text as the server keeps it: undefined when empty, a number when valid, else null. */
export function parseAway(text: string): number | undefined | null {
	const trimmed = text.trim();
	if (trimmed === "") return undefined;
	if (!/^\d+$/.test(trimmed)) return null;
	const minutes = Number(trimmed);
	return isAwayMinutes(minutes) ? minutes : null;
}

interface Props {
	open: boolean;
	defaults: DefaultsValue;
	lists: ModelLists;
	/** The agents signed in; the others are still listed, marked. */
	connected: readonly Cli[];
	/** L30: the agents whose program wasn't found. */
	missing?: readonly Cli[];
	/** The agents not yet checked for the first time: listed with no mark. */
	checking?: readonly Cli[];
	/** Sends the request; resolves to the server's refusal, if any. The parent closes the dialog on success. */
	onSave(next: DefaultsValue): Promise<string | undefined>;
	onClose(): void;
}

const ROLES = [["home", "Conversations"], ["planner", "Planner"]] as const;

/** A choice as the server keeps it: no empty keys, an effort only with a model. */
function clean(choice: Choice | undefined): Choice | undefined {
	if (!choice) return undefined;
	return { cli: choice.cli, ...(choice.model !== undefined ? { model: choice.model } : {}), ...(choice.model !== undefined && choice.effort !== undefined ? { effort: choice.effort } : {}) };
}

function same(a: DefaultsValue, b: DefaultsValue): boolean {
	return ROLES.every(([role]) => JSON.stringify(clean(a[role])) === JSON.stringify(clean(b[role])))
		&& (a.awayMinutes ?? AWAY_MINUTES.default) === (b.awayMinutes ?? AWAY_MINUTES.default);
}

export function DefaultsDialog({ open, defaults, lists, connected, missing, checking, onSave, onClose }: Props) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [value, setValue] = useState<DefaultsValue>(defaults);
	const [away, setAway] = useState(defaults.awayMinutes?.toString() ?? "");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string>();
	const heading = useId();
	const help = useId();
	const ids = useId();
	const awayId = `${ids}-away`;

	useEffect(() => {
		const element = dialog.current;
		if (!element) return;
		if (open && !element.open) {
			setValue(defaults);
			setAway(defaults.awayMinutes?.toString() ?? "");
			setError(undefined);
			element.showModal();
		} else if (!open && element.open) {
			element.close();
		}
		// Only `open` opens or closes it: a state push while it's open must not reset the selects.
	}, [open]);

	const minutes = parseAway(away);
	const invalid = minutes === null;
	const unchanged = !invalid && same({ ...value, ...(minutes !== undefined ? { awayMinutes: minutes } : { awayMinutes: undefined }) }, defaults);
	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (unchanged || invalid || saving) return;
		setSaving(true);
		setError(undefined);
		try {
			const next: DefaultsValue = {};
			for (const [role] of ROLES) {
				const choice = clean(value[role]);
				if (choice) next[role] = choice;
			}
			if (minutes !== undefined) next.awayMinutes = minutes;
			setError(await onSave(next));
		} finally {
			setSaving(false);
		}
	};

	return (
		<dialog ref={dialog} className="dialog" aria-labelledby={heading} aria-busy={saving || undefined} onCancel={(event) => {
			// Esc: the parent closes it, so `open` stays the one source of truth.
			event.preventDefault();
			onClose();
		}}>
			<form className="dialog-form" onSubmit={(event) => void submit(event)}>
				<h2 id={heading} className="dialog-title">Defaults</h2>
				{ROLES.map(([role, legend]) => {
					const choice = value[role];
					const list = choice ? lists[choice.cli] ?? [] : [];
					const model = list.find((m) => m.id === choice?.model);
					const efforts = model?.efforts ?? [];
					const set = (next: Choice | undefined) => setValue((all) => ({ ...all, [role]: next }));
					const id = (part: string) => `${ids}-${role}-${part}`;
					return (
						<fieldset key={role} className="defaults-row" aria-describedby={help}>
							<legend className="defaults-legend">{legend}</legend>
							<div className="defaults-fields">
								<div className="defaults-field">
									<label className="picker-label" htmlFor={id("agent")}>Agent</label>
									<select id={id("agent")} className="picker-select" value={choice?.cli ?? ""} disabled={saving}
										onChange={(e) => set(CLIS.find((c) => c === e.target.value) ? { cli: e.target.value as Cli } : undefined)}>
										<option value="">Not set</option>
										{CLIS.map((c) => <option key={c} value={c}>{agentOption(c, connected, missing, checking)}</option>)}
									</select>
								</div>
								<div className="defaults-field">
									<label className="picker-label" htmlFor={id("model")}>Model</label>
									<select id={id("model")} className="picker-select" value={model?.id ?? ""} disabled={saving || !choice}
										onChange={(e) => {
											const next = list.find((m) => m.id === e.target.value);
											if (choice) set({ cli: choice.cli, ...(next ? { model: next.id } : {}) });
										}}>
										<option value="">Default model</option>
										{list.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
									</select>
								</div>
								<div className="defaults-field">
									<label className="picker-label" htmlFor={id("effort")}>Effort</label>
									<select id={id("effort")} className="picker-select" value={model && choice?.effort !== undefined && efforts.includes(choice.effort) ? choice.effort : ""}
										disabled={saving || !model || efforts.length === 0}
										onChange={(e) => {
											const effort = efforts.find((level) => level === e.target.value);
											if (choice && model) set({ cli: choice.cli, model: model.id, ...(effort !== undefined ? { effort } : {}) });
										}}>
										<option value="">Default effort</option>
										{efforts.map((level) => <option key={level} value={level}>{level}</option>)}
									</select>
								</div>
							</div>
						</fieldset>
					);
				})}
				<fieldset className="defaults-row">
					<legend className="defaults-legend">What now?</legend>
					<div className="defaults-field">
						<label className="picker-label" htmlFor={awayId}>Away time (minutes)</label>
						<input id={awayId} className="dialog-input defaults-away" name="awayMinutes" autoComplete="off" type="number" inputMode="numeric" min={AWAY_MINUTES.min} max={AWAY_MINUTES.max} step={1}
							placeholder={String(AWAY_MINUTES.default)} value={away} disabled={saving} aria-invalid={invalid || undefined}
							aria-describedby={invalid ? `${awayId}-help ${awayId}-error` : `${awayId}-help`} onChange={(e) => setAway(e.target.value)} />
						<p id={`${awayId}-help`} className="muted dialog-help">{AWAY_HELP}</p>
						{invalid && <p id={`${awayId}-error`} className="error defaults-error" role="alert">{AWAY_ERROR}</p>}
					</div>
				</fieldset>
				<p id={help} className="muted dialog-help">
					A new conversation starts with these. A planner uses them unless you pick others on the card. Choosing on the card also updates Planner.
				</p>
				{error && <p className="error defaults-error" role="alert">{error}</p>}
				<div className="dialog-actions">
					<button type="button" className="button button-small" onClick={onClose}>Cancel</button>
					<button type="submit" className="button button-small" disabled={unchanged || invalid || saving} aria-busy={saving}>{saving ? "Saving…" : "Save"}</button>
				</div>
			</form>
		</dialog>
	);
}

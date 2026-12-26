// One button that opens one pane to choose the agent, its model and its effort, with what is left of each plan limit
// (AgentPicker.md). No agent, model, level or limit is named here: they come from what the agent reports, as plain text.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ModelLists } from "../main/proposals.ts";
import type { Cli, ModelOption, UsageLimit } from "../main/policy.ts";
import { Icon } from "./Icon.tsx";
import { CLI_LABELS, CLIS } from "./labels.ts";
import type { AgentChoice } from "./SessionPanel.tsx";
import { glanceLimits, isLow, limitApplies, resetWords, useUsage } from "./UsagePanel.tsx";

export interface PickerAgent {
	cli: Cli;
	label: string;
	/** Why it can't start: "Not signed in", "Not found". It can still be chosen. */
	note?: string;
	/** Its program is on this Mac. */
	found: boolean;
}

/** Agents as the picker lists them. One still being checked has no note. */
export function pickerAgents(connected: readonly Cli[], missing: readonly Cli[] = [], checking: readonly Cli[] = [], clis: readonly Cli[] = CLIS): PickerAgent[] {
	return clis.map((cli) => {
		const found = !missing.includes(cli), note = !found ? "Not found" : connected.includes(cli) || checking.includes(cli) ? undefined : "Not signed in";
		return { cli, label: CLI_LABELS[cli], found, ...(note && { note }) };
	});
}

/** "<agent> · <model> · <effort>": the default model reads "Default", the default effort isn't said. */
export function pickLabel({ cli, model, effort }: AgentChoice, agents: readonly PickerAgent[], lists?: ModelLists): string {
	const name = model === undefined ? "Default" : lists?.[cli]?.find((m) => m.id === model)?.label ?? model;
	return [agents.find((a) => a.cli === cli)?.label ?? CLI_LABELS[cli], name, effort].filter(Boolean).join(" · ");
}

/** From five agents, only those on this Mac and the chosen one show; `more` counts the rest. */
export function splitAgents(agents: readonly PickerAgent[], chosen: Cli): { shown: readonly PickerAgent[]; more: number } {
	const shown = agents.length < 5 ? agents : agents.filter((a) => a.found || a.cli === chosen);
	return { shown, more: agents.length - shown.length };
}

export interface PickNote {
	text: string;
	low: boolean;
}

const note = (limit: UsageLimit | undefined, label = limit?.label): PickNote | undefined =>
	limit && { text: limit.left <= 0 ? "Limit reached" : `${label} · ${limit.left}% left`, low: isLow(limit.left) };

/**
 * What is left, by the panel's own rules: `agent` is the limit its closed Usage row shows with no model in use; `model`
 * a limit of that model's own, once it is low; `line` the used-up limit that applies to the chosen model, else a low
 * one for every model that the agent's note doesn't show. No numbers: nothing, never a guess.
 */
export function pickNotes(limits: readonly UsageLimit[] | undefined, now: Date, chosen?: ModelOption): { agent?: PickNote; model(model: ModelOption): PickNote | undefined; line?: string } {
	const all = limits ?? [], byLeft = (a: UsageLimit, b: UsageLimit) => a.left - b.left;
	const { limit: shown } = glanceLimits(all), { limit: applies } = glanceLimits(all, chosen);
	const near = all.filter((l) => !l.scoped && l !== shown && isLow(l.left)).sort(byLeft)[0];
	const resets = (limit: UsageLimit) => (resetWords(limit.resetsAt, now) ? ` Resets ${resetWords(limit.resetsAt, now)}.` : "");
	const line = applies && applies.left <= 0 ? `${applies.window === "5h" ? applies.label.replace("5 hours", "5-hour") : applies.label} limit reached.${resets(applies)}`
		: near && `${near.label}: ${near.left}% left.${resets(near)}`;
	return {
		agent: note(shown), line,
		model: (model) => {
			const own = all.filter((l) => l.scoped && isLow(l.left) && limitApplies(l, model)).sort(byLeft)[0];
			return note(own, own?.label.split(" · ")[0]);
		},
	};
}

function Option({ group, name, note, checked, onChoose, className = "", muted }: { group: string; name: string; note?: PickNote; checked: boolean; onChoose(): void; className?: string; muted?: boolean }) {
	return (
		<label className={`agent-option ${className}`.trimEnd()} data-muted={muted || undefined}>
			<input type="radio" className="visually-hidden" name={group} aria-label={note && `${name}, ${note.text}`} checked={checked} onChange={onChoose} />
			<span className="agent-option-words">
				<span className="agent-option-name">{name}</span>
				{note && <span className="agent-note" data-low={note.low || undefined}>{note.text}</span>}
			</span>
			{checked && !className && <Icon name="check" size="line" />}
		</label>
	);
}

// Divs, not paragraphs: the panels the pane opens in style theirs.
function Group({ id, title, className, children, after }: { id: string; title: string; className: string; children: ReactNode; after?: ReactNode }) {
	return (
		<div className={className}>
			<div className="agent-heading" id={id}>{title}</div>
			<div role="radiogroup" aria-labelledby={id}>{children}</div>
			{after}
		</div>
	);
}

interface AgentPaneProps {
	agents: readonly PickerAgent[];
	lists?: ModelLists;
	value: AgentChoice;
	/** The started conversation's own choice; without it, nothing has started. */
	started?: AgentChoice;
	limitsOf(cli: Cli): readonly UsageLimit[] | undefined;
	now: Date;
	onChoose(choice: AgentChoice): void;
	onSwitch?(): void;
}

/** The pane's own content: agents, the chosen one's models, its efforts, and the switch in a started conversation. */
export function AgentPane({ agents, lists, value, started, limitsOf, now, onChoose, onSwitch }: AgentPaneProps) {
	const id = useId();
	const [all, setAll] = useState(false);
	const { shown, more } = splitAgents(agents, value.cli);
	const { cli } = value, label = agents.find((a) => a.cli === cli)?.label ?? CLI_LABELS[cli];
	const models = lists?.[cli], model = models?.find((m) => m.id === value.model);
	const notes = pickNotes(limitsOf(cli), now, model);
	// In a started conversation the default can't be set again once there is a model.
	const defaults = !(started?.cli === cli && started.model !== undefined);
	const efforts = model?.efforts ?? [];
	const pick = (next: ModelOption) => onChoose({ cli, model: next.id, ...(value.effort !== undefined && next.efforts.includes(value.effort) && { effort: value.effort }) });
	return (
		<>
			<div className="agent-columns">
				<Group id={`${id}-agent`} title="Agent" className="agent-column" after={!all && more > 0 && (
					<button type="button" className="agent-more" onClick={(event) => {
						// The button goes, so the focus goes back to the group.
						event.currentTarget.closest(".agent-column")?.querySelector<HTMLElement>("input:checked")?.focus();
						setAll(true);
					}}>{`Show ${more} more`}</button>
				)}>
					{(all ? agents : shown).map((agent) => (
						<Option key={agent.cli} group={`${id}-agent`} name={agent.label} note={agent.note ? { text: agent.note, low: false } : pickNotes(limitsOf(agent.cli), now).agent}
							checked={agent.cli === cli} muted={agent.note !== undefined} onChoose={() => onChoose(agent.cli === started?.cli ? started : { cli: agent.cli })} />
					))}
				</Group>
				<Group id={`${id}-model`} title="Model" className="agent-column" after={<>
					{!models && <div className="agent-hint">{`Start a ${label} session once to list its models.`}</div>}
					{notes.line && <div className="agent-hint">{notes.line}</div>}
				</>}>
					{defaults && <Option group={`${id}-model`} name="Default" checked={value.model === undefined} onChoose={() => onChoose({ cli })} />}
					{models?.map((m) => <Option key={m.id} group={`${id}-model`} name={m.label} note={notes.model(m)} checked={m.id === value.model} onChoose={() => pick(m)} />)}
				</Group>
			</div>
			{model && efforts.length > 0 && (
				<Group id={`${id}-effort`} title="Effort" className="agent-efforts">
					<Option group={`${id}-effort`} className="agent-effort" name="Default" checked={value.effort === undefined} onChoose={() => onChoose({ cli, model: model.id })} />
					{efforts.map((effort) => <Option key={effort} group={`${id}-effort`} className="agent-effort" name={effort} checked={effort === value.effort} onChoose={() => onChoose({ cli, model: model.id, effort })} />)}
				</Group>
			)}
			{started && started.cli !== cli && (
				<div className="agent-switch">
					<div>{`This starts a fresh ${label} session, with a handoff from this conversation.`}</div>
					<button type="button" className="button button-primary" onClick={onSwitch}>{`Switch to ${label}`}</button>
				</div>
			)}
		</>
	);
}

export interface AgentPickerProps {
	/** Every agent this place offers; with none, the button says so and is off. */
	agents: readonly PickerAgent[];
	lists?: ModelLists;
	value: AgentChoice;
	/** A choice, applied at once. */
	onChange(choice: AgentChoice): void;
	/** Marks a started conversation: another agent is only picked in the pane until "Switch to <agent>" is pressed. */
	onSwitch?(choice: AgentChoice): void;
	disabled?: boolean;
	/** Why it is disabled: the button's title. */
	reason?: string;
	/** No border: in the composer. */
	bare?: boolean;
	/** The id of the words beside the button that describe it: "Build with". */
	describedBy?: string;
}

export function AgentPicker({ agents, lists, value, onChange, onSwitch, disabled = false, reason, bare, describedBy }: AgentPickerProps) {
	const id = useId();
	const pane = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	// Another agent for a started conversation, until it is switched to; gone when the pane closes.
	const [pick, setPick] = useState<AgentChoice>();
	const { agents: usage, now } = useUsage();
	const none = agents.length === 0, off = disabled || none;
	const label = none ? "No agent signed in" : pickLabel(value, agents, lists);
	useEffect(() => {
		if (off && pane.current?.matches(":popover-open")) pane.current.hidePopover();
	}, [off]);
	const choose = (choice: AgentChoice) => {
		const other = onSwitch !== undefined && choice.cli !== value.cli;
		setPick(other ? choice : undefined);
		if (!other && choice !== value) onChange(choice);
	};
	return (
		<>
			<button type="button" className={bare ? "button agent-picker agent-picker-bare" : "button agent-picker"} popoverTarget={id} aria-haspopup="dialog" aria-expanded={open}
				aria-label={`Agent, model and effort: ${label}`} aria-describedby={describedBy} disabled={off} title={disabled ? reason : undefined}>
				<span className="agent-picker-label">{label}</span>
				<Icon name="chevron-down" size="line" />
			</button>
			<div ref={pane} id={id} popover="auto" className="agent-pane" role="dialog" aria-label="Agent, model and effort"
				onBeforeToggle={(event) => event.newState === "open" && setOpen(true)}
				onToggle={(event) => {
					if (event.newState === "open") {
						const chosen = event.currentTarget.querySelectorAll<HTMLElement>("input:checked");
						for (const input of chosen) input.parentElement?.scrollIntoView({ block: "nearest" });
						return chosen[0]?.focus();
					}
					setOpen(false);
					setPick(undefined);
				}}>
				{open && (
					<AgentPane agents={agents} {...(lists ? { lists } : {})} value={pick ?? value} {...(onSwitch ? { started: value } : {})} now={now}
						limitsOf={(cli) => usage.find((u) => u.cli === cli)?.limits} onChoose={choose}
						onSwitch={() => {
							if (pick) onSwitch?.(pick);
							pane.current?.hidePopover();
						}} />
				)}
			</div>
		</>
	);
}

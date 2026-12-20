// A proposal card (M8c, ADR-0026; docs/design/components/Chat.md#proposalcard-m8c): an agent's
// suggestion for the next step, drawn by OpenUI's <Renderer> from the card's OpenUI Lang with
// Lokkit's own components only. Only the reason is agent text, shown as plain text; every button
// label is Lokkit's (actionLabel). A click is checked by proposalAction, then handed to the window's
// existing switch, model and start handlers, which the server checks again (invariant 1).
import { Renderer, useTriggerAction } from "@openuidev/react-lang";
import { Component, createContext, useContext, useId, useMemo, useState, type ReactNode } from "react";
import type { Cli } from "../main/policy.ts";
import { actionLabel, COMPONENTS, handoffChoice, handoffSummary, proposalAction, proposalLibrary, proposalParses, type ActionComponent, type ModelLists, type ProposalAction } from "../main/proposals.ts";

/** The action type each button reports through OpenUI; anything else is ignored. */
const ACTION = "lokkit:proposal";

export interface ProposalCardProps {
	id: string;
	/** The card's OpenUI Lang, as the server checked it. */
	ui: string;
	/** Lokkit's one-line summary: shown when the card can't be drawn. */
	summary: string;
	/** False for a settled card or one from history: a record, no buttons. */
	live: boolean;
	/** True only while the session is idle. */
	enabled: boolean;
	/** The session's agent, for a model's label in Use <model>. */
	cli: Cli;
	/** Both agents' model lists, this session's own for its agent. */
	lists: ModelLists;
	/** M9a: the agents signed in, which a PlanHandoff's Agent select offers. */
	connected?: readonly Cli[];
	/** M9a: the project's planner default, a PlanHandoff's second prefill. */
	plannerDefault?: Choice;
	/** The server's refusal of the last click. */
	error?: string;
	/** A checked action; the card stays busy until it settles. */
	onAction(id: string, action: ProposalAction): Promise<void> | void;
	onDismiss(id: string): void;
}

interface CardState {
	live: boolean;
	/** The buttons can be pressed: live, enabled and not waiting on a click. */
	pressable: boolean;
	cli: Cli;
	lists: ModelLists;
	connected: readonly Cli[];
	plannerDefault?: Choice;
	labelId: string;
	/** The disabled line's id, while it shows. */
	describedBy?: string;
	onDismiss(): void;
}

type Choice = { cli: Cli; model?: string; effort?: string };

const Card = createContext<CardState | null>(null);

type Rendered = { props: Record<string, unknown>; renderNode?: (value: unknown) => ReactNode };

/** The root: the label, the reason as plain text, then the actions and Dismiss in one wrapping row. */
function Root({ props, renderNode }: Rendered) {
	const card = useContext(Card);
	if (!card) return null;
	return (
		<>
			<span className="chat-proposal-label" id={card.labelId}>Suggestion</span>
			<p className="chat-proposal-reason">{typeof props.reason === "string" ? props.reason : ""}</p>
			<div className="chat-proposal-actions">
				{renderNode?.(props.actions)}
				{card.live && (
					<button type="button" className="button button-small button-quiet" disabled={!card.pressable} aria-describedby={card.describedBy} onClick={card.onDismiss}>
						Dismiss
					</button>
				)}
			</div>
		</>
	);
}

/** One action component: Lokkit's label from the checked action; a button while live, else text. */
function action(name: ActionComponent) {
	return function Action({ props }: Rendered) {
		const card = useContext(Card);
		const trigger = useTriggerAction();
		const fields = Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined && value !== null));
		const checked = proposalAction({ kind: COMPONENTS[name].kind, ...fields });
		if (!card || !checked) return null;
		const label = actionLabel(checked, card.cli, card.lists);
		if (!card.live) return <span className="chat-proposal-action">{label}</span>;
		return (
			<button type="button" className="button button-small" disabled={!card.pressable} aria-describedby={card.describedBy}
				onClick={() => void trigger(label, undefined, { type: ACTION, params: checked })}>
				{label}
			</button>
		);
	};
}

const AGENTS: Readonly<Record<Cli, string>> = { claude: "Claude Code", codex: "Codex" };

/**
 * PlanHandoff's first values (Chat.md "PlanHandoff (M9a)"): the card's own, else the planner default,
 * else Home's own agent on its default model. Each select falls back to the next source when the
 * lists (or, for the agent, the signed-in agents) don't hold a value; none when no agent is signed in.
 */
export function handoffPrefill(own: Partial<Choice>, card: { cli: Cli; connected: readonly Cli[]; lists: ModelLists; plannerDefault?: Choice }): Choice | null {
	const sources: Partial<Choice>[] = [own, card.plannerDefault ?? {}, { cli: card.cli }];
	const cli = sources.map((s) => s.cli).find((c): c is Cli => c !== undefined && card.connected.includes(c));
	if (!cli) return null;
	const list = card.lists[cli] ?? [];
	const source = sources.find((s) => s.cli === cli && s.model !== undefined && list.some((m) => m.id === s.model));
	if (!source) return { cli };
	const model = list.find((m) => m.id === source.model)!;
	const effort = sources.find((s) => s.cli === cli && s.model === model.id && s.effort !== undefined && model.efforts.includes(s.effort))?.effort;
	return { cli, model: model.id, ...(effort !== undefined ? { effort } : {}) };
}

/**
 * Home's handoff (M9a): Agent, Model and Effort selects, then Plan. Every option label is Lokkit's: an
 * agent's name, "Default model", "Default effort", and a model's label from Lokkit's saved list.
 */
function PlanHandoff({ props }: Rendered) {
	const card = useContext(Card);
	const trigger = useTriggerAction();
	const ids = { agent: useId(), model: useId(), effort: useId() };
	const fields = Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined && value !== null));
	const checked = proposalAction({ kind: "plan-handoff", ...fields });
	const own: Partial<Choice> = checked?.kind === "plan-handoff" ? checked : {};
	const [choice, setChoice] = useState<Choice | null>(() => (card ? handoffPrefill(own, card) : null));
	if (!card || !checked) return null;
	if (!card.live) {
		// The record: what was picked, or what the card offered.
		const shown = choice ?? handoffChoice(own, card);
		return <span className="chat-proposal-action">{handoffSummary(shown, card.lists)}</span>;
	}
	if (!choice) {
		return (
			<>
				<span className="chat-proposal-note">Sign in to an agent to plan.</span>
				<button type="button" className="button button-small" disabled>Plan</button>
			</>
		);
	}
	const list = card.lists[choice.cli] ?? [];
	const model = list.find((m) => m.id === choice.model);
	const efforts = model?.efforts ?? [];
	const off = !card.pressable;
	const describe = card.describedBy;
	const send = () => {
		const params = { kind: "plan-handoff", cli: choice.cli, ...(model ? { model: model.id } : {}), ...(model && choice.effort !== undefined ? { effort: choice.effort } : {}) };
		void trigger("Plan", undefined, { type: ACTION, params });
	};
	return (
		<>
			<div className="chat-handoff-fields">
				<div className="chat-handoff-field">
					<label className="picker-label" htmlFor={ids.agent}>Agent</label>
					<select id={ids.agent} className="picker-select" value={choice.cli} disabled={off} aria-describedby={describe}
						onChange={(e) => {
							const cli = card.connected.find((c) => c === e.target.value);
							if (cli) setChoice({ cli });
						}}>
						{card.connected.map((c) => <option key={c} value={c}>{AGENTS[c]}</option>)}
					</select>
				</div>
				<div className="chat-handoff-field">
					<label className="picker-label" htmlFor={ids.model}>Model</label>
					<select id={ids.model} className="picker-select" value={model?.id ?? ""} disabled={off} aria-describedby={describe}
						onChange={(e) => {
							const next = list.find((m) => m.id === e.target.value);
							setChoice({ cli: choice.cli, ...(next ? { model: next.id } : {}) });
						}}>
						<option value="">Default model</option>
						{list.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
					</select>
				</div>
				<div className="chat-handoff-field">
					<label className="picker-label" htmlFor={ids.effort}>Effort</label>
					<select id={ids.effort} className="picker-select" value={choice.effort ?? ""} disabled={off || !model || efforts.length === 0} aria-describedby={describe}
						onChange={(e) => {
							const effort = efforts.find((level) => level === e.target.value);
							setChoice({ cli: choice.cli, ...(model ? { model: model.id } : {}), ...(effort !== undefined ? { effort } : {}) });
						}}>
						<option value="">Default effort</option>
						{efforts.map((level) => <option key={level} value={level}>{level}</option>)}
					</select>
				</div>
			</div>
			<button type="button" className="button button-small" disabled={off} aria-describedby={describe} onClick={send}>
				{actionLabel(checked, card.cli, card.lists)}
			</button>
		</>
	);
}

const LIBRARY = proposalLibrary({
	ProposalCard: Root,
	SwitchAgent: action("SwitchAgent"),
	// M10c: Transcript draws a commit offer's card from the project state (Offer.tsx), never through OpenUI.
	CommitOffer: () => null,
	SetModel: action("SetModel"),
	PlanHandoff,
});

/** A card that throws while drawing shows its summary instead. */
class Fallback extends Component<{ summary: string; children: ReactNode }, { failed: boolean }> {
	override state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	override render() {
		return this.state.failed ? <p className="chat-proposal-reason">{this.props.summary}</p> : this.props.children;
	}
}

export function ProposalCard({ id, ui, summary, live, enabled, cli, lists, connected = [], plannerDefault, error, onAction, onDismiss }: ProposalCardProps) {
	const labelId = useId();
	const lineId = useId();
	const [busy, setBusy] = useState(false);
	// A card that doesn't parse into Lokkit's root would draw nothing: its summary stands in.
	const unparsed = useMemo(() => !proposalParses(ui), [ui]);
	const waiting = live && !enabled;
	const card: CardState = {
		live, pressable: live && enabled && !busy, cli, lists, connected, ...(plannerDefault ? { plannerDefault } : {}), labelId,
		...(waiting ? { describedBy: lineId } : {}),
		onDismiss: () => onDismiss(id),
	};
	const act = async (event: { type: string; params?: unknown }) => {
		if (event.type !== ACTION || !card.pressable) return;
		const checked = proposalAction(event.params);
		if (!checked) return;
		setBusy(true);
		try {
			await onAction(id, checked);
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="chat-proposal" role="group" aria-labelledby={labelId} aria-busy={busy || undefined}>
			{unparsed ? (
				<>
					<span className="chat-proposal-label" id={labelId}>Suggestion</span>
					<p className="chat-proposal-reason">{summary}</p>
				</>
			) : (
				<Fallback summary={summary}>
					<Card.Provider value={card}>
						<Renderer response={ui} library={LIBRARY} isStreaming={false} onAction={(event) => void act(event)} />
					</Card.Provider>
				</Fallback>
			)}
			{waiting && <p className="chat-proposal-note" id={lineId}>Available when the agent finishes its turn.</p>}
			{error && <p className="chat-proposal-error" role="alert">{error}</p>}
		</div>
	);
}

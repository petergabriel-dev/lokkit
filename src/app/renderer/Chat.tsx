// The chat view in the Worklog style (docs/design/components/Chat.md): the Transcript of a live
// session. Agent text is Markdown rendered to React elements with links and images as plain text and
// no raw HTML (invariant 10); the user's text is plain.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AgentStatus, ChatQuestion, ChatRow, Cli, Mode } from "../main/policy.ts";
import type { ModelLists, ProposalAction } from "../main/proposals.ts";
import { endsStopped } from "./chat.ts";
import { OfferSlot, offerAnnouncement, type OfferProps } from "./Offer.tsx";
import { ProposalCard } from "./Proposal.tsx";
import { interleave, newlyNeedingYou, type PlacedWork, type WorkItem } from "./work.ts";

// Links show their text and images their alt text: nothing in agent text can navigate or load.
const MARKDOWN: Components = {
	a: ({ children }) => <>{children}</>,
	img: ({ alt }) => <>{alt ?? ""}</>,
};
const PLUGINS = [remarkGfm];

/** Agent text as Markdown; raw HTML in it stays text. */
export function AgentText({ text }: { text: string }) {
	return (
		<div className="chat-prose">
			<Markdown remarkPlugins={PLUGINS} components={MARKDOWN} skipHtml={false}>
				{text}
			</Markdown>
		</div>
	);
}

const ANNOUNCE: Partial<Record<AgentStatus, string>> = { idle: "Agent replied", waiting: "Agent needs an answer", ended: "Session ended" };
/** A turn the user stopped ends idle too, after Lokkit's "Stopped." notice (row 77). */
const ANNOUNCE_STOPPED = "Agent stopped";

export interface TranscriptProps {
	rows: readonly ChatRow[];
	/** How many older rows the reducer dropped (chat.ts MAX_ROWS). */
	hidden?: number;
	mode: Mode;
	status: AgentStatus;
	onAnswer(id: string, answers: Record<string, string>): void;
	/** Why an answer was refused, by question id. */
	questionErrors?: Readonly<Record<string, string>>;
	/** M8c: proposal cards. Without onProposal, cards are records. */
	cards?: ProposalProps;
	/** M9b: Home's work rows, each after the row count it was placed at; never logged or sent to the agent. */
	work?: TranscriptWork;
	/** M10c: the project's commit offers, for a proposal row that names one, live or saved. */
	offers?: OfferProps;
}

/** Home's work rows (M9b): where they sit, how App draws one, and what the status region says once. */
export interface TranscriptWork {
	placed: readonly PlacedWork[];
	render(item: WorkItem): ReactNode;
	announce?: string;
	/** M9c: the row count the last gather placed its rows at, where "What now?" goes. */
	heading?: number;
	/** M9c: changes with each gather, which is announced and scrolled to once. */
	gathered?: number;
}

/** M9c: the heading over Home's gathered open work, and what the status region says once per gather. */
export const WHAT_NOW = "What now?";
export const whatNowAnnouncement = (open: number) => `${WHAT_NOW} ${open} open.`;

/** What the Transcript needs to draw clickable proposal cards (M8c). */
export interface ProposalProps {
	cli: Cli;
	lists: ModelLists;
	/** M9a: the agents signed in, and the project's planner default, for a PlanHandoff's selects. */
	connected?: readonly Cli[];
	plannerDefault?: { cli: Cli; model?: string; effort?: string };
	/** The server's refusal of a card's last click, by card id. */
	errors?: Readonly<Record<string, string>>;
	onAction(cardId: string, action: ProposalAction): Promise<void> | void;
	onDismiss(cardId: string): void;
}

export function Transcript({ rows, hidden = 0, mode, status, onAnswer, questionErrors = {}, cards, work, offers }: TranscriptProps) {
	const scroller = useRef<HTMLDivElement>(null);
	const atBottom = useRef(true);
	const [announcement, setAnnouncement] = useState("");
	const previous = useRef(status);

	// Announce a change of state once, never the streamed text. "Agent replied" only after a turn.
	useEffect(() => {
		const from = previous.current;
		previous.current = status;
		if (from === status) return;
		if (status === "idle" && from !== "working" && from !== "waiting") return;
		const text = status === "idle" && endsStopped(rows) ? ANNOUNCE_STOPPED : ANNOUNCE[status];
		if (text) setAnnouncement(text);
	}, [status]);

	// A new live card's summary is announced once (M8c); a settled one or one from history isn't.
	const announcedCard = useRef<string | undefined>(undefined);
	const lastCard = rows.findLast((r) => r.kind === "proposal");
	useEffect(() => {
		if (!lastCard || lastCard.kind !== "proposal" || lastCard.settled || announcedCard.current === lastCard.id) return;
		announcedCard.current = lastCard.id;
		setAnnouncement(lastCard.summary);
	}, [lastCard]);

	// M10c: an offer of this transcript that settles (committed, or nothing left) is said once.
	const offerStates = useRef<Map<string, string> | undefined>(undefined);
	const shownOffers = offers?.offers;
	useEffect(() => {
		if (!shownOffers) return;
		const ids = new Set(rows.flatMap((r) => (r.kind === "proposal" && r.offer ? [r.offer] : [])));
		const before = offerStates.current;
		offerStates.current = new Map(shownOffers.filter((o) => ids.has(o.id)).map((o) => [o.id, o.state]));
		if (!before) return;
		for (const offer of shownOffers) {
			const said = ids.has(offer.id) && before.has(offer.id) && before.get(offer.id) !== offer.state ? offerAnnouncement(offer) : undefined;
			if (said) setAnnouncement(said);
		}
	}, [shownOffers]);

	// M9b: a work row's change, said once in Lokkit's words.
	const announce = work?.announce;
	useEffect(() => {
		if (announce) setAnnouncement(announce);
	}, [announce]);

	// M9b: each work row drawn once per placement, so a Home delta re-renders none of them.
	const placed = work?.placed;
	const draw = work?.render;
	const drawn = useMemo(() => new Map((placed ?? []).map((p) => [p.item.key, draw!(p.item)])), [placed, draw]);
	const heading = work?.heading;
	const entries = useMemo(() => interleave(rows, hidden, placed ?? [], heading), [rows, hidden, placed, heading]);

	// M9c: a gather is said once, in Lokkit's words, and scrolls the transcript to the bottom once, without motion.
	const gathered = work?.gathered;
	useEffect(() => {
		if (gathered === undefined) return;
		const open = (placed ?? []).filter((p) => p.at === heading).length;
		if (open) setAnnouncement(whatNowAnnouncement(open));
	}, [gathered]);
	useLayoutEffect(() => {
		const el = scroller.current;
		if (gathered === undefined || !el) return;
		el.scrollTop = el.scrollHeight;
		atBottom.current = true;
	}, [gathered]);

	// M10b: a row that turns to need the user while the view is scrolled up: the view stays put and "needs you ↓"
	// points to it. Checked before the follow below, which only scrolls when the view is already at the bottom.
	const [marker, setMarker] = useState<string>();
	const lastPlaced = useRef(placed);
	useLayoutEffect(() => {
		const before = lastPlaced.current;
		lastPlaced.current = placed;
		const key = before && placed ? newlyNeedingYou(before, placed) : undefined;
		if (key !== undefined && !atBottom.current) setMarker(key);
	}, [placed]);
	const toMarked = () => {
		const row = marker === undefined ? null : scroller.current?.querySelector(`[data-work="${CSS.escape(marker)}"]`);
		row?.firstElementChild?.scrollIntoView({ block: "nearest" });
		setMarker(undefined);
	};

	// Follow new rows, and a new or moved work row, only while the view is already at the bottom.
	useLayoutEffect(() => {
		const el = scroller.current;
		if (el && atBottom.current) el.scrollTop = el.scrollHeight;
	}, [rows, status, placed]);
	const onScroll = () => {
		const el = scroller.current;
		if (!el) return;
		atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
		if (atBottom.current) setMarker(undefined);
	};

	const empty = rows.length === 0 && hidden === 0;
	return (
		<>
			<div className={`chat-transcript chat-mode-${mode}`} ref={scroller} onScroll={onScroll} tabIndex={0} aria-label="Conversation" role="region">
				{hidden > 0 && <p className="chat-row chat-muted">Earlier rows hidden</p>}
				{status === "starting" ? (
					<p className="chat-row chat-muted">starting…</p>
				) : empty ? (
					<p className="chat-row chat-muted">Send a message to start.</p>
				) : null}
				{entries.map((entry) => entry.kind === "heading" ? (
					<h3 key="what-now" className="work-heading">{WHAT_NOW}</h3>
				) : entry.kind === "work" ? (
					// The same key wherever the row moves, so its focus and a QuestionCard's picks go with it. The wrapper
					// draws no box (display: contents); the marker finds the row by it.
					<div key={`work:${entry.item.key}`} className="chat-work" data-work={entry.item.key}>{drawn.get(entry.item.key)}</div>
				) : (
					<Row key={`${entry.row.kind}:${entry.row.id}`} row={entry.row} onAnswer={onAnswer} error={entry.row.kind === "question" ? questionErrors[entry.row.id] : undefined} status={status} cards={cards} offers={offers} />
				))}
				{status === "working" && <p className="chat-row chat-muted">working…</p>}
				{marker !== undefined && <button type="button" className="work-marker" onClick={toMarked}>needs you ↓</button>}
			</div>
			<div className="visually-hidden" role="status">
				{announcement}
			</div>
		</>
	);
}

function Row({ row, onAnswer, error, status, cards, offers }: { row: ChatRow; onAnswer: TranscriptProps["onAnswer"]; error?: string; status: AgentStatus; cards?: ProposalProps; offers?: OfferProps }) {
	switch (row.kind) {
		case "user":
			return <div className="chat-row chat-user">{row.text}</div>;
		case "agent":
			return (
				<div className="chat-row chat-agent">
					<AgentText text={row.text} />
				</div>
			);
		case "tool":
			return <ToolRow row={row} />;
		case "question":
			return (
				<div className="chat-row">
					<QuestionCard id={row.id} questions={row.questions} answers={row.answers} withdrawn={row.withdrawn === true} onAnswer={onAnswer} error={error} />
				</div>
			);
		case "proposal":
			// M10c: a commit offer's card reads the offer's saved state, in live and saved transcripts alike.
			if (row.offer) return <div className="chat-row"><OfferSlot id={row.offer} summary={row.summary} offers={offers} /></div>;
			return (
				<div className="chat-row">
					<ProposalCard id={row.id} ui={row.ui} summary={row.summary} live={!row.settled && cards !== undefined && status !== "ended" && status !== "error"}
						enabled={status === "idle"} cli={cards?.cli ?? "claude"} lists={cards?.lists ?? {}} connected={cards?.connected ?? []}
						{...(cards?.plannerDefault ? { plannerDefault: cards.plannerDefault } : {})} {...(cards?.errors?.[row.id] ? { error: cards.errors[row.id] } : {})}
						onAction={(id, action) => cards?.onAction(id, action)} onDismiss={(id) => cards?.onDismiss(id)} />
				</div>
			);
		case "notice":
			return row.level === "error" ? (
				<p className="chat-row chat-notice error" role="alert">
					{row.text}
				</p>
			) : (
				<p className="chat-row chat-notice chat-muted">{row.text}</p>
			);
	}
}

function ToolRow({ row }: { row: Extract<ChatRow, { kind: "tool" }> }) {
	const [open, setOpen] = useState(false);
	const output = [row.diff, row.detail].filter(Boolean).join("\n\n");
	return (
		<div className="chat-tool">
			<button type="button" className={`chat-tool-line chat-tool-${row.state}`} aria-expanded={open} onClick={() => setOpen(!open)}>
				<span className="chat-tool-name">{row.name}</span>
				<span className="chat-tool-summary">{row.summary}</span>
				<span className="chat-tool-state">{row.state}</span>
			</button>
			{open && <pre className="chat-code">{output || "No output."}</pre>}
		</div>
	);
}

/** Section 1's cap on a user message, in UTF-8 bytes; the main process checks it again. */
export const MAX_MESSAGE_BYTES = 64 * 1024;
const encoder = new TextEncoder();

/** What a key in the Composer does: Enter sends, Shift+Enter adds a line, Escape stops a turn; never during IME composition. */
export function composerKey(key: { key: string; shiftKey: boolean; isComposing: boolean; keyCode?: number }, working: boolean): "send" | "stop" | null {
	// keyCode 229: the key that ends a composition, which some IMEs report with isComposing false.
	if (key.isComposing || key.keyCode === 229) return null;
	if (key.key === "Enter" && !key.shiftKey) return "send";
	if (key.key === "Escape" && working) return "stop";
	return null;
}

/** The Composer's state for a status and the text typed so far. */
export function composerState(status: AgentStatus, text: string, error?: string): { closed: boolean; working: boolean; canSend: boolean; problem?: string } {
	const closed = status === "starting" || status === "ended" || status === "error";
	const working = status === "working" || status === "waiting";
	const tooLong = encoder.encode(text).length > MAX_MESSAGE_BYTES;
	const problem = tooLong ? "This message is too long." : error;
	return { closed, working, canSend: !closed && text.trim() !== "" && !tooLong, ...(problem ? { problem } : {}) };
}

export interface ComposerProps {
	/** The agent's name, as in "Message Claude Code…". */
	agent: string;
	status: AgentStatus;
	error?: string;
	onSend(text: string): void;
	onStop(): void;
	/** The panel focuses the field when it's activated (task 11). */
	textareaRef?: Ref<HTMLTextAreaElement>;
	/** M10a: the field's placeholder; "Message <agent>…" when left out. */
	placeholder?: string;
	/** M10a: the agent picker, at the composer's lower left with Send at its lower right. */
	picker?: ReactNode;
	/** M10a: a kept draft. Given, the field shows it and Send leaves it for the owner to clear. */
	value?: string;
	onChange?(text: string): void;
	/** M10a: a start is pending: Send reads "Starting…". */
	busy?: boolean;
}

export function Composer({ agent, status, error, onSend, onStop, textareaRef, placeholder, picker, value, onChange, busy = false }: ComposerProps) {
	const [own, setOwn] = useState("");
	const text = value ?? own;
	const setText = (next: string) => (onChange ? onChange(next) : setOwn(next));
	const errorId = useId();
	const { closed, working, canSend, problem } = composerState(status, text, error);
	const send = () => {
		if (!canSend) return;
		onSend(text);
		if (value === undefined) setOwn("");
	};
	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		const action = composerKey({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode }, working);
		if (action === null) return;
		event.preventDefault();
		if (action === "send") send();
		else onStop();
	};
	const buttons = (
		<div className="chat-composer-buttons">
			{working && (
				<button type="button" className="button button-small" onClick={onStop}>
					Stop
				</button>
			)}
			<button type="button" className="button button-small button-primary" disabled={!canSend} aria-busy={busy || undefined} onClick={send}>
				{busy ? "Starting…" : "Send"}
			</button>
		</div>
	);
	return (
		<div className="chat-composer">
			<div className="chat-composer-row">
				<textarea
					ref={textareaRef}
					className="chat-composer-input"
					aria-label={`Message to ${agent}`}
					placeholder={placeholder ?? `Message ${agent}…`}
					rows={1}
					value={text}
					disabled={closed}
					aria-invalid={problem ? true : undefined}
					aria-describedby={problem ? errorId : undefined}
					onChange={(event) => setText(event.target.value)}
					onKeyDown={onKeyDown}
				/>
				{!picker && buttons}
			</div>
			{picker && (
				<div className="chat-composer-foot">
					<div className="chat-composer-picker">{picker}</div>
					{buttons}
				</div>
			)}
			{status === "ended" && <p className="chat-composer-line chat-muted">This thread has ended. Resume it to continue.</p>}
			{problem && (
				<p id={errorId} className="chat-composer-line error" role="alert">
					{problem}
				</p>
			)}
		</div>
	);
}

/** One question's picks: the options chosen, and the Other text when Other is chosen. */
export interface Pick {
	chosen: readonly string[];
	other: string | null;
}

/**
 * The answers to send, keyed by question text, or null until every question has one. A multiple
 * choice joins its labels with ", ", as Claude's AskUserQuestion reads them.
 */
export function questionAnswers(questions: readonly ChatQuestion[], picks: readonly Pick[]): Record<string, string> | null {
	const answers: Record<string, string> = {};
	for (const [i, q] of questions.entries()) {
		const pick = picks[i] ?? { chosen: [], other: null };
		const other = pick.other?.trim();
		const labels = [...pick.chosen.filter((label) => q.options.some((o) => o.label === label)), ...(other ? [other] : [])];
		if (labels.length === 0 || (pick.other !== null && !other)) return null;
		answers[q.question] = q.multiSelect ? labels.join(", ") : labels[0]!;
	}
	return answers;
}

export interface QuestionCardProps {
	id: string;
	questions: readonly ChatQuestion[];
	answers?: Readonly<Record<string, string>>;
	/** The user stopped the turn before answering: greyed, with no Submit (row 77). */
	withdrawn?: boolean;
	onAnswer(id: string, answers: Record<string, string>): void;
	/** Why the answer was refused; shown under the card. */
	error?: string;
}

export function QuestionCard({ id, questions, answers, withdrawn = false, onAnswer, error }: QuestionCardProps) {
	const name = useId();
	const [picks, setPicks] = useState<Pick[]>(() => questions.map(() => ({ chosen: [], other: null })));
	const [sending, setSending] = useState(false);
	useEffect(() => setSending(false), [error]);
	const answered = answers !== undefined;
	const closed = answered || withdrawn;
	const ready = questionAnswers(questions, picks);
	const update = (i: number, next: (pick: Pick, multi: boolean) => Pick) => setPicks((all) => all.map((pick, j) => (j === i ? next(pick, questions[i]!.multiSelect) : pick)));
	const choose = (i: number, label: string, on: boolean) =>
		update(i, (pick, multi) => (multi ? { ...pick, chosen: on ? [...pick.chosen, label] : pick.chosen.filter((l) => l !== label) } : { chosen: [label], other: null }));
	const chooseOther = (i: number, on: boolean) => update(i, (pick, multi) => (multi ? { ...pick, other: on ? (pick.other ?? "") : null } : { chosen: [], other: on ? (pick.other ?? "") : null }));
	const typeOther = (i: number, text: string) => update(i, (pick, multi) => (multi ? { ...pick, other: text } : { chosen: [], other: text }));
	const submit = () => {
		if (!ready || closed || sending) return;
		setSending(true);
		onAnswer(id, ready);
	};
	return (
		<div className="chat-question" aria-busy={sending && !closed ? true : undefined}>
			{questions.map((q, i) => {
				const group = `${name}-${i}`;
				const pick = picks[i]!;
				const type = q.multiSelect ? "checkbox" : "radio";
				return (
					<fieldset key={i} className="chat-question-set" disabled={closed || sending}>
						<legend className="chat-question-legend">
							{q.header && <span className="chat-question-header">{q.header}</span>}
							<span className="chat-question-text">{q.question}</span>
						</legend>
						{q.options.map((option) => (
							<label key={option.label} className="chat-question-option">
								<input type={type} name={group} checked={pick.chosen.includes(option.label)} onChange={(event) => choose(i, option.label, event.target.checked)} />
								<span>
									<span className="chat-question-label">{option.label}</span>
									{option.description && <span className="chat-question-description">{option.description}</span>}
								</span>
							</label>
						))}
						<label className="chat-question-option">
							<input type={type} name={group} checked={pick.other !== null} onChange={(event) => chooseOther(i, event.target.checked)} />
							<span className="chat-question-label">Other</span>
							<input
								type="text"
								className="chat-question-other"
								aria-label={`Other answer to: ${q.question}`}
								value={pick.other ?? ""}
								onChange={(event) => typeOther(i, event.target.value)}
							/>
						</label>
						{answered && <p className="chat-question-answer">Answered: {answers[q.question] ?? "no answer"}</p>}
					</fieldset>
				);
			})}
			{!answered && withdrawn && <p className="chat-question-answer">Not answered: stopped</p>}
			{!closed && (
				<button type="button" className="button button-small" disabled={!ready || sending} onClick={submit}>
					{sending ? "Sending…" : "Submit"}
				</button>
			)}
			{error && (
				<p className="chat-question-error error" role="alert">
					{error}
				</p>
			)}
		</div>
	);
}

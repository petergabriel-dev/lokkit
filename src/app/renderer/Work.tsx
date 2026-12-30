// A conversation's work rows (M9b; M10b, Chat.md "WorkRow with Open, Reply and answered"): a Build's or a planner's
// state in Lokkit's words, Open (the WorkerModal), Reply in place, a planner's pending question as the same
// QuestionCard its thread shows, the Approve Build card, and a waiting revision's Approve revision…, Show changes
// and Dismiss. Merge and Discard never appear on a row (invariants 1 and 4); Approve revision… asks in main's
// native confirmation (invariant 10). The conversation's agent gets nothing from a row.
// Agent text (titles, labels, questions, previews) is plain React text: never markup, never a link (invariant 10).
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Cli, OrderView, ProjectStateView } from "../main/policy.ts";
import { MAX_MESSAGE_BYTES, QuestionCard } from "./Chat.tsx";
import { IconButton } from "./Icon.tsx";
import { buildWords } from "./labels.ts";
import { OrderLine, type OrderLineProps } from "./OrderLine.tsx";
import { ApproveBuild, TaskBar, type BuildChoice } from "./PlansPane.tsx";
import { canOpen, canReply, needsYou, PLANNER_STATE_WORDS, type WorkerItem, type WorkerTab, type WorkItem } from "./work.ts";

/** What a worker's own question needs, on its row and on its piece of the group's card (GroupCard.tsx). */
export interface WorkAsksProps {
	item: WorkerItem;
	/** Refused answers, by question id. */
	questionErrors?: Readonly<Record<string, string>>;
	/** M10b: opens the row's worker in the WorkerModal, on Chat unless a tab is given. */
	onOpen(item: WorkItem, tab?: WorkerTab): void;
	/** M10b: the user's reply to the row's worker; resolves to the refusal in words, or nothing once sent. */
	onReply(item: WorkerItem, text: string): Promise<string | undefined>;
	/** M10b: a waiting revision's Approve revision…: main asks in its native confirmation. */
	onApproveRevision(buildId: string, planId: string): void | Promise<unknown>;
	/** M10b: dismisses the Build's plan change. */
	onDismiss(buildId: string): void | Promise<unknown>;
	/** A planner's question, answered here: its own answer, through the window's session:answer. */
	onAnswer(session: string, questionId: string, answers: Record<string, string>): void;
}

export interface WorkRowProps extends WorkAsksProps {
	/** M10b: the user answered this row (a QuestionCard or a Reply) and it hasn't asked again. */
	answered?: boolean;
	connected: readonly Cli[];
	models?: ProjectStateView["models"];
	/** The plan whose Build is starting, if any. */
	approving?: string;
	/** Why this card's approval was refused. */
	approveError?: string;
	buildCap?: string;
	onApprove(planId: string, choice: BuildChoice): void;
	/** Orders: this row's order (a planner's by `planner`, a Build request's by `plan`, a Build's by `buildId`), as its last line. */
	order?: OrderView;
	/** Cancel order: resolves to Lokkit's refusal in words, or nothing once canceled. */
	onCancelOrder?(id: string): Promise<string | undefined>;
	/** Switch to ‹branch› on an order that waits for it. */
	onSwitchBranch?: OrderLineProps["onSwitch"];
	/** Show files on an order that waits for uncommitted files. */
	onShowFiles?(): void;
	/** Open conversation: selects that conversation and resumes it if it isn't live. */
	onOpenConversation?(id: string): void;
}

/** One work row's state in words, as its group's label says it. A piece that waits for the user itself says so; else it reads as its worker does. */
export function workStateWords(item: WorkItem): string {
	switch (item.kind) {
		case "piece":
			return item.worker && !item.attention.startsWith("hold:") ? workStateWords(item.worker) : "Needs you";
		case "build":
			return `${buildWords(item.state, item.order?.phase)} · ${item.done}/${item.total}`;
		case "planner":
			return PLANNER_STATE_WORDS[item.state];
		case "approve":
			return item.record.taskCount === 1 ? "1 task" : `${item.record.taskCount} tasks`;
	}
}

const encoder = new TextEncoder();

/** The longest answer to a question about a piece; the server checks it again (policy.ts, MAX_HOLD_ANSWER). */
export const MAX_ANSWER = 2000;

interface ReplyBoxProps {
	/** A reply to the worker itself, the user's answer about a piece, which the conversation asked for (GroupCard.md), or a message in place of approving a split (ApprovalCards.md). */
	kind: "Planner" | "Build" | "Piece" | "Split";
	title: string;
	onSend(text: string): Promise<string | undefined>;
	/** `sent`: the text went out; otherwise the user took it back. */
	onClose(sent?: true): void;
}

/**
 * M10b: the Reply box, inside the row under its line. The text stays on failure with the reason under it; on
 * success the box closes. Esc is Cancel. While it sends, Send keeps the focus (aria-disabled).
 */
export function ReplyBox({ kind, title, onSend, onClose }: ReplyBoxProps) {
	const id = useId();
	const field = useRef<HTMLTextAreaElement>(null);
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const [error, setError] = useState<string>();
	useEffect(() => field.current?.focus(), []);
	const tooLong = kind === "Piece" ? text.length > MAX_ANSWER : encoder.encode(text).length > MAX_MESSAGE_BYTES;
	const canSend = !sending && text.trim() !== "" && !tooLong;
	const send = async () => {
		if (!canSend) return;
		setSending(true);
		setError(undefined);
		const refused = await onSend(text);
		setSending(false);
		if (refused === undefined) onClose(true);
		else setError(refused);
	};
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "Escape" || sending) return;
		event.preventDefault();
		event.stopPropagation();
		onClose();
	};
	const problem = tooLong ? (kind === "Piece" ? "This answer is too long." : "This reply is too long.") : error;
	return (
		<div className="work-reply" onKeyDown={onKeyDown}>
			<label className="work-reply-label" htmlFor={id}>{kind === "Split" ? "What should change?" : kind === "Piece" ? `Your answer about ${title}` : `Reply to ${kind} · ${title}`}</label>
			<textarea ref={field} id={id} className="work-reply-field" rows={3} value={text} disabled={sending}
				aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-error` : undefined}
				onChange={(event) => setText(event.target.value)} />
			{problem && <p id={`${id}-error`} className="error" role="alert">{problem}</p>}
			<div className="work-reply-actions">
				<button type="button" className="button button-small" disabled={!canSend && !sending} aria-disabled={sending || undefined} aria-busy={sending || undefined} onClick={() => void send()}>
					{sending ? "Sending…" : kind === "Piece" || kind === "Split" ? "Send" : kind === "Planner" ? "Send to planner" : "Send to Build"}
				</button>
				<button type="button" className="button button-small" disabled={sending} onClick={() => onClose()}>Cancel</button>
			</div>
		</div>
	);
}

// A row's actions are quiet Buttons (M10d); Open and Reply are icons.
const button = (label: string, onClick: () => void, disabled = false) => (
	<button type="button" className="button button-small button-quiet" disabled={disabled} onClick={onClick}>{label}</button>
);

/** The parts of a worker's own question: its row lays them out in its card, a piece of the group's card under its line. */
interface WorkAsks {
	/** A planner's pending questions, with Reply. */
	questions: ReactNode;
	/** The first lines of a planner's last reply. */
	preview: ReactNode;
	/** A plan change's buttons. */
	changes: ReactNode;
	/** Reply, where the questions don't already have it. */
	reply: ReactNode;
	/** The Reply box, while it's open. */
	box: ReactNode;
}

/** What a worker asks, and how the user answers it. `onSent` puts the focus once a reply went out; else it is back on Reply. */
export function useWorkAsks(props: WorkAsksProps, onSent?: () => void): WorkAsks {
	const { item } = props;
	const [replying, setReplying] = useState(false);
	const [changing, setChanging] = useState(false);
	const replyButton = useRef<HTMLButtonElement>(null);
	const closeReply = (sent?: true) => {
		setReplying(false);
		if (sent && onSent) onSent();
		else requestAnimationFrame(() => replyButton.current?.focus());
	};
	// The plan-change buttons wait for the one that's sending.
	const change = (run: () => void | Promise<unknown>) => () => {
		const result = run();
		if (!(result instanceof Promise)) return;
		setChanging(true);
		void result.finally(() => setChanging(false));
	};
	// One question with one choice: Reply sits beside Submit and takes Other's place. Several questions, or a multiple choice, keep Other.
	const asked = item.kind === "planner" && item.state === "asking" ? item.questions.flatMap((q) => q.questions) : [];
	const own = asked.length === 1 && !asked[0]!.multiSelect;
	const reply = canReply(item) && (own
		? <button ref={replyButton} type="button" className="button button-small button-quiet" aria-expanded={replying} onClick={() => setReplying(true)}>Reply in your own words</button>
		: <IconButton ref={replyButton} icon="reply" name="Reply" aria-expanded={replying} onClick={() => setReplying(true)} />);
	const asking = item.kind === "planner" && item.state === "asking";
	const session = item.kind === "planner" ? item.session : null;
	return {
		questions: item.kind === "planner" && asking && session !== null && (
			<>
				{item.questions.map((q) => (
					<QuestionCard key={q.id} id={q.id} questions={q.questions} answers={q.answers} error={props.questionErrors?.[q.id]}
						onAnswer={(id, answers) => props.onAnswer(session, id, answers)} {...(own && reply ? { reply } : {})} />
				))}
				{!own && reply}
			</>
		),
		preview: item.kind === "planner" && item.preview !== undefined && <p className="work-preview">{item.preview}</p>,
		changes: item.kind === "build" && (
			<>
				{item.revision !== undefined && button("Approve revision…", change(() => props.onApproveRevision(item.build, item.revision!)), changing)}
				{item.revision !== undefined && button("Show changes", () => props.onOpen(item, "tasks"))}
				{item.state === "plan change" && button("Dismiss", change(() => props.onDismiss(item.build)), changing)}
			</>
		),
		// An asking planner's Reply sits under its questions.
		reply: !asking && reply,
		box: replying && <ReplyBox kind={item.kind === "build" ? "Build" : "Planner"} title={item.kind === "planner" ? item.label : item.title} onSend={(text) => props.onReply(item, text)} onClose={closeReply} />,
	};
}

export function WorkRow(props: WorkRowProps) {
	const { item } = props;
	const openButton = useRef<HTMLButtonElement>(null);
	const { questions, preview, changes, reply, box: replyBox } = useWorkAsks(props);
	const answered = props.answered === true && item.kind !== "approve";
	const needs = needsYou(item) && !answered;
	const words = answered ? "answered" : workStateWords(item);
	const open = <IconButton ref={openButton} icon="maximize-2" name="Open" onClick={() => props.onOpen(item)} />;
	// The card's last line; once a button takes it away, focus goes to the row's Open button.
	const orderLine = props.order && (
		<OrderLine order={props.order} withSaid={false} onCancel={props.onCancelOrder ?? (async () => undefined)} onSwitch={props.onSwitchBranch ?? (async () => undefined)} onShowFiles={props.onShowFiles ?? (() => {})} onOpen={props.onOpenConversation ?? (() => {})}
			focusAfter={() => requestAnimationFrame(() => openButton.current?.focus())} />
	);
	const state = <span className="work-state" data-answered={answered || undefined}>{words}</span>;

	switch (item.kind) {
		case "build":
			return (
				<div className="chat-row">
					<div className="work-card" data-mode="build" data-needs={needs || undefined} role="group" aria-label={`Build: ${item.title}, ${words}`}>
						<div className="work-line">
							<span className="mode-word">Build</span>
							<span className="work-title">{item.title}</span>
							{state}
							<span className="work-actions">
								{open}
								{item.state === "ready to review" && button("Open review", () => props.onOpen(item, "review"))}
								{changes}
								{reply}
							</span>
						</div>
						{item.state !== "discarded" && <TaskBar done={item.done} total={item.total} />}
						{orderLine}
						{replyBox}
					</div>
				</div>
			);
		case "planner":
			return (
				<div className="chat-row">
					<div className="work-card" data-mode="plan" data-needs={needs || undefined} role="group" aria-label={`Planner: ${item.label}, ${words}`}>
						<div className="work-line">
							<span className="mode-word">Planner</span>
							<span className="work-title">{item.label}</span>
							{state}
							{(canOpen(item) || reply) && (
								<span className="work-actions">
									{canOpen(item) && open}
									{reply}
								</span>
							)}
						</div>
						{questions && (
							<div className="work-body">
								<p className="work-from">From {item.label}</p>
								{questions}
							</div>
						)}
						{preview}
						{orderLine}
						{replyBox}
					</div>
				</div>
			);
		case "approve":
			return (
				<div className="chat-row">
					<div className="work-card" data-mode="build" data-needs={needs || undefined} role="group" aria-label={`Build requested: ${item.title}`}>
						<div className="work-line">
							<span className="work-label">Build requested</span>
							<span className="work-title">{item.title}</span>
							{state}
							<span className="work-actions">
								{button("Read the plan", () => props.onOpen(item, "plan"))}
								{open}
							</span>
						</div>
						<div className="work-body">
							<ApproveBuild plan={item.record} agent={item.request.cli} models={props.models} connected={props.connected} approving={props.approving}
								error={props.approveError} buildCap={props.buildCap} onApprove={props.onApprove} />
						</div>
						{orderLine}
					</div>
				</div>
			);
	}
}

// The card of one order for several features, above the message box (GroupCard.md, ADR-0049): each piece with its state, the
// questions that need the user, and Cancel order. Main says every state; the card only words it. What a piece's own planner
// or Build asks is WorkRow's (useWorkAsks). Titles, reasons, questions, options and paths are plain React text: never
// markup, never a link (invariant 10).
import { useEffect, useId, useRef, useState, type FocusEvent, type ReactNode } from "react";
import type { GroupView, PieceState, PieceView } from "../main/policy.ts";
import { QuestionCard } from "./Chat.tsx";
import { Icon, IconButton, type IconName } from "./Icon.tsx";
import { TaskBar } from "./PlansPane.tsx";
import { canOpen, type PieceItem, type WorkerItem, type WorkerTab } from "./work.ts";
import { ReplyBox, useWorkAsks, type WorkAsksProps } from "./Work.tsx";

/** A window this high or less shows a new card folded (px). */
export const FOLD_HEIGHT = 700;
// More marks than this don't fit beside a title; the numbers stay.
const MAX_BAR = 40;

type Refused = Promise<string | undefined>;

export interface GroupCardProps {
	group: GroupView;
	/** The pieces' work items, for what their own workers ask and for opening them. */
	items: readonly PieceItem[];
	folded: boolean;
	onFold(folded: boolean): void;
	onOpen(item: PieceItem, tab?: WorkerTab): void;
	/** Each resolves to Lokkit's refusal in words, or nothing. */
	onAnswer(piece: number, answer: string): Refused;
	onRetry(piece?: number): Refused;
	onCancel(): Refused;
	/** What WorkRow needs for a worker's own question. */
	asks(item: WorkerItem): Omit<WorkAsksProps, "item">;
	/** The card went while it had the focus, as after Cancel order: the message box takes it. */
	onGone(): void;
}

const WORDS: Readonly<Record<Exclude<PieceState, "done">, string>> = {
	place: "Starts when another is done", planning: "Planning…", "plan-check": "Checking the plan", building: "Building", paused: "Paused", next: "Next to merge", behind: "Waits to merge",
	update: "Bringing it up to date", conflict: "Fixing a conflict", fixing: "Fixing it", check: "Being checked", tests: "Running the tests", ready: "Ready to review", needs: "Needs you", out: "Left out",
};
/** Lokkit, or its Build or conversation, is on it. */
const TURNING: ReadonlySet<PieceState> = new Set(["plan-check", "update", "conflict", "fixing", "check", "tests"]);

export const finishedWord = ({ build, merge }: Pick<GroupView, "build" | "merge">): string => (merge ? "Merged" : build ? "Built" : "Planned");

/** A piece's state in words. */
export const pieceWords = (group: GroupView, piece: PieceView): string =>
	piece.state === "done" ? finishedWord(group) : piece.state === "building" && piece.total ? `Building · ${piece.done}/${piece.total}` : WORDS[piece.state];

/** Its mark: an icon, or none for its number. A plan is checked only while the conversation is open. */
export const pieceMark = (group: GroupView, { state }: PieceView): IconName | undefined =>
	state === "done" ? "check" : state === "needs" || state === "ready" ? "circle-alert" : state === "next" || state === "behind" || (state === "plan-check" && group.waits) ? "clock" : TURNING.has(state) ? "loader-circle" : undefined;

const more = ([first, ...rest]: readonly string[]): string => `${first}${rest.length ? ` and ${rest.length} more` : ""}`;

/** The muted line under a piece, if it has one. */
export function pieceUnder(group: GroupView, { state, with: others = [], files = [] }: PieceView): string | undefined {
	if (state === "paused") return "Open it to go on.";
	if (state === "conflict") {
		const place = [...(others.length ? [`with ${more(others)}`] : []), ...(files.length ? [`in ${more(files)}`] : [])].join(", ");
		return place ? `${place[0]!.toUpperCase()}${place.slice(1)}` : undefined;
	}
	if (state !== "tests" || !others.length) return undefined;
	return `Together with ${others.length === 2 ? others.join(" and ") : more(others)}, which ${others.length === 1 ? "is" : "are"} already on ${group.branch}`;
}

/** "1 of 3 merged": a piece left out isn't counted, and an order to build counts Builds with every task committed. */
export function groupProgress(group: GroupView): string {
	const going = group.pieces.filter((p) => p.state !== "out");
	const done = going.filter((p) => p.state === "done" || (group.build && !group.merge && p.total !== undefined && p.total > 0 && p.done === p.total));
	return `${done.length} of ${going.length} ${finishedWord(group).toLowerCase()}`;
}

const FIRST: readonly PieceState[] = ["tests", "check", "update", "conflict", "fixing", "next", "plan-check"];

/** The folded card's line: the piece Lokkit is on, then the others counted. What is finished, left out or needs the user isn't in it. */
export function groupSummary(group: GroupView): string {
	const lead = FIRST.map((state) => group.pieces.find((p) => p.state === state)).find(Boolean);
	const count = (word: string, ...states: PieceState[]) => {
		const n = group.pieces.filter((p) => p !== lead && states.includes(p.state)).length;
		return n ? [`${n} ${word}`] : [];
	};
	const words = lead && WORDS[lead.state as keyof typeof WORDS];
	return [
		...(lead && words ? [`${lead.title}: ${words[0]!.toLowerCase()}${words.slice(1)}`] : []),
		...count("building", "building"), ...count("planning", "planning"), ...count("to review", "ready"), ...count("paused", "paused"), ...count("waiting", "place", "behind", ...FIRST),
	].join(" · ");
}

/** What is newly so for the screen reader: a piece merged, or waits for the user. */
export const groupNews = (group: GroupView, before: ReadonlyMap<number, PieceState>): string =>
	group.pieces.flatMap(({ number, title, state }) => {
		const was = before.get(number);
		if (state === was) return [];
		if (state === "done") return group.merge ? [`${title} merged.`] : [];
		return state === "needs" || state === "ready" ? [`${title} needs you.`] : [];
	}).join(" ");

const sentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);

/** Runs a request once at a time and keeps its refusal: `run` does nothing while one is pending. */
function useRequest(): { pending: boolean; error?: string; run(request: () => Refused): Refused } {
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string>();
	return {
		pending, ...(error !== undefined ? { error } : {}),
		run: async (request) => {
			if (pending) return undefined;
			setPending(true);
			setError(undefined);
			const refused = await request();
			setPending(false);
			setError(refused);
			return refused;
		},
	};
}

/** aria-disabled, not disabled, so it keeps focus while its request is pending. */
const quiet = (label: string, pending: boolean, onClick: () => void, describedBy?: string) => (
	<button type="button" className="button button-quiet" aria-disabled={pending || undefined} aria-busy={pending || undefined} aria-describedby={describedBy} onClick={onClick}>{label}</button>
);

interface HoldAsksProps {
	piece: PieceView;
	onAnswer: GroupCardProps["onAnswer"];
	onRetry: GroupCardProps["onRetry"];
	onSent(): void;
}

/** What a held piece asks: the conversation's question, or the reason with Try again. The box for the user's own words stays as it is when the question comes. */
function HoldAsks({ piece, onAnswer, onRetry, onSent }: HoldAsksProps) {
	const { number, question, options } = piece;
	const [own, setOwn] = useState(false);
	const answer = useRequest();
	const retry = useRequest();
	const words = useRef<HTMLButtonElement>(null);
	const send = async (text: string): Refused => {
		const refused = await onAnswer(number, text);
		if (refused === undefined) onSent();
		return refused;
	};
	const ownWords = <button ref={words} type="button" className="button button-small button-quiet" aria-expanded={own} onClick={() => setOwn(true)}>Reply in your own words</button>;
	return (
		<>
			{question !== undefined && options ? (
				<QuestionCard key={question} id={`${number}`} questions={[{ question, header: "", multiSelect: false, options: options.map((o) => ({ label: o.label, description: o.note ?? "" })) }]}
					{...(answer.error !== undefined && !own ? { error: answer.error } : {})} reply={ownWords} replying={own} onAnswer={(_id, answers) => void answer.run(() => send(answers[question]!))} />
			) : (
				<>
					<p className="group-why">{question ?? sentence(piece.reason ?? "")}</p>
					{!own && (
						<div className="chat-question-actions">
							{question === undefined && <button type="button" className="button button-small" aria-disabled={retry.pending || undefined} aria-busy={retry.pending || undefined} onClick={() => void retry.run(() => onRetry(number))}>Try again</button>}
							{ownWords}
						</div>
					)}
					{retry.error !== undefined && !own && <p className="group-error error" role="alert">{retry.error}</p>}
				</>
			)}
			{own && <ReplyBox key="own" kind="Piece" title={piece.title} onSend={send} onClose={(sent) => {
				setOwn(false);
				if (!sent) requestAnimationFrame(() => words.current?.focus());
			}} />}
		</>
	);
}

/** What its own planner or Build asks, as its row in the transcript would show it. */
function WorkerAsks({ onSent, ...props }: WorkAsksProps & { onSent(): void }) {
	const { questions, preview, changes, reply, box } = useWorkAsks(props, onSent);
	const { item } = props;
	return (
		<>
			{questions}
			{preview}
			{item.kind === "build" && item.reason !== undefined && <p className="group-why">{sentence(item.reason)}</p>}
			{!box && (changes || reply) && <div className="chat-question-actions">{changes}{reply}</div>}
			{box}
		</>
	);
}

/** The card's last line: how the order goes on, or why it waits, and Cancel order. */
function GroupLine({ group, onRetry, onCancel }: Pick<GroupCardProps, "group" | "onRetry" | "onCancel">) {
	const id = useId();
	const retry = useRequest();
	const cancel = useRequest();
	const folder = group.waits ? undefined : group.folder;
	const [icon, words]: [IconName, string] = group.waits ? ["clock", `Waits until you open ${group.conversation}`]
		: folder !== undefined ? ["circle-alert", sentence(folder)]
		: ["git-merge", group.merge ? `One at a time into ${group.branch}, as each is ready` : group.build ? "Each one builds when its plan is saved" : "Each one gets its own plan"];
	const said = `From your message: “${group.said}”`;
	const error = cancel.error ?? (folder !== undefined ? retry.error : undefined);
	return (
		<div className="order">
			<div className="order-line" title={said} data-attention={group.waits || folder !== undefined || undefined}>
				<Icon name={icon} size="line" />
				<span className="order-words">{words}</span>
				<span id={id} className="visually-hidden">{said}</span>
				<span className="order-actions">
					{folder !== undefined && quiet("Try again", retry.pending, () => void retry.run(() => onRetry()))}
					{quiet("Cancel order", cancel.pending, () => void cancel.run(onCancel), id)}
				</span>
			</div>
			{error !== undefined && <p className="order-error" role="alert">{error}</p>}
		</div>
	);
}

export function GroupCard({ group, items, folded, onFold, onOpen, onAnswer, onRetry, onCancel, asks, onGone }: GroupCardProps) {
	const title = useId();
	const card = useRef<HTMLDivElement>(null);
	const { pieces } = group;
	const needs = pieces.some((p) => p.state === "needs");
	const shown = folded ? pieces.filter((p) => p.state === "needs") : pieces;
	const summary = folded ? groupSummary(group) : "";

	// Said once each, and never what was already so when the card appeared.
	const before = useRef<ReadonlyMap<number, PieceState>>(new Map(pieces.map((p) => [p.number, p.state])));
	const [news, setNews] = useState("");
	useEffect(() => {
		const said = groupNews(group, before.current);
		before.current = new Map(pieces.map((p) => [p.number, p.state]));
		if (said) setNews(said);
	}, [group]);

	// The piece whose controls have the focus, or 0 for the card's own. When what had it goes, as an answered question does,
	// the focus would fall to the page: it goes to that piece's row, or to the fold button where a folded card has none.
	const held = useRef<number>(undefined);
	const toPiece = (number: number) => (card.current?.querySelector<HTMLElement>(`[data-piece="${number}"] > .group-row`) ?? card.current?.querySelector<HTMLElement>(".group-head button"))?.focus();
	const onFocus = (event: FocusEvent<HTMLElement>) => {
		held.current = Number(event.target.closest<HTMLElement>("[data-piece]")?.dataset.piece ?? 0);
	};
	const onBlur = () => {
		// Another app in front takes the focus from the window, not from the element.
		if (!card.current?.contains(document.activeElement)) held.current = undefined;
	};
	useEffect(() => {
		if (held.current === undefined || document.activeElement !== document.body) return;
		if (card.current?.offsetParent === null) held.current = undefined;
		else toPiece(held.current);
	});
	const gone = useRef(onGone);
	gone.current = onGone;
	useEffect(() => () => {
		if (held.current !== undefined && document.activeElement === document.body) gone.current();
	}, []);
	/** After an answer went out: the piece's row, unless the user went on somewhere else meanwhile. */
	const sentFrom = (number: number) => () => {
		if (held.current === number || document.activeElement === document.body) toPiece(number);
	};

	const under = (piece: PieceView, item: PieceItem | undefined): ReactNode => {
		if (piece.state === "needs" && piece.at !== undefined) return <HoldAsks key={piece.at} piece={piece} onAnswer={onAnswer} onRetry={onRetry} onSent={sentFrom(piece.number)} />;
		if (piece.state === "needs" && item?.worker) return <WorkerAsks key={item.worker.key} {...asks(item.worker)} item={item.worker} onSent={sentFrom(piece.number)} />;
		const line = pieceUnder(group, piece);
		return line !== undefined && <p className="group-note">{line}</p>;
	};

	return (
		<div ref={card} className="group-card" role="group" aria-labelledby={title} data-needs={needs || pieces.some((p) => p.state === "ready") || undefined} onFocus={onFocus} onBlur={onBlur}>
			<div className="group-head">
				<span id={title} className="group-title">{`${pieces.length} separate features`}</span>
				<span className="group-progress">{groupProgress(group)}</span>
				<IconButton icon="chevron-down" name={folded ? `Show all ${pieces.length}` : "Show less"} aria-expanded={!folded} onClick={() => onFold(!folded)} />
			</div>
			{summary && <p className="group-summary">{summary}</p>}
			{shown.length > 0 && (
				<ol className="group-list">
					{shown.map((piece) => {
						const item = items.find((i) => i.number === piece.number);
						const opens = item !== undefined && canOpen(item);
						const words = pieceWords(group, piece);
						const icon = pieceMark(group, piece);
						const more = under(piece, item);
						return (
							<li key={piece.number} data-piece={piece.number} data-state={piece.state}>
								<button type="button" className="group-row" aria-label={`${piece.title}, ${words}`} aria-disabled={!opens || undefined}
									onClick={() => opens && onOpen(item, item.worker?.kind === "build" && item.worker.total > 0 && item.worker.done === item.worker.total ? "review" : "chat")}>
									<span className="group-mark" aria-hidden="true">{icon ? <Icon name={icon} size="line" /> : piece.number}</span>
									<span className="group-name">{piece.title}</span>
									<span className="group-state" data-turning={icon === "loader-circle" || undefined}>
										{piece.state === "building" && piece.total !== undefined && piece.total <= MAX_BAR && <TaskBar done={piece.done ?? 0} total={piece.total} />}
										{words}
									</span>
									{opens && <Icon name="maximize-2" size="line" />}
								</button>
								{more && <div className="group-under">{more}</div>}
							</li>
						);
					})}
				</ol>
			)}
			{!(folded && needs) && <GroupLine group={group} onRetry={onRetry} onCancel={onCancel} />}
			<span className="visually-hidden" aria-live="polite">{news}</span>
		</div>
	);
}

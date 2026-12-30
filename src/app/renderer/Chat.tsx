// The chat view in the Worklog style (docs/design/components/Chat.md): the Transcript of a live
// session. Agent text is Markdown rendered to React elements with links and images as plain text and
// no raw HTML (invariant 10); the user's text is plain.
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode, type Ref } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { CommandInfo } from "../main/commands.ts";
import type { AgentStatus, Attachment, ChatQuestion, ChatRow, Cli, CommandListResult, CommandRunResult, FileSearchResult, Mode, ObjectKind, ObjectSnapshot, SkillListResult, SnapshotResult, SnippetListResult, SnippetRead } from "../main/policy.ts";
import type { SkillHit } from "../main/skills.ts";
import type { ModelLists, ProposalAction } from "../main/proposals.ts";
import {
	activeHit, atGroups, firstFew, groupHeading, shownHits, atMatches, baseName, droppedItems, inserted, isLinkDrop, MORE_MATCH, needsConfirming, NO_SLASH, NOTHING_MATCHES, OBJECT_WORDS, commandEnded, sharedNote, slashGroups, SNIPPET_TOO_LONG, snippetGone, SOURCE_WORDS, stepHit,
	type ComposerAction, type DraftAttachment, type DroppedItem, type GroupState, type MentionGroup, type MentionHit, type ObjectItem, type SnippetItem,
} from "./attach.ts";
import {
	consumeToken, deleteBack, deleteBackward, deleteForward, deleteLineForward, deleteWordForward, draftBytes, draftClipboard, draftHasContent, draftLength, EMPTY_DRAFT, EMPTY_HISTORY, insertText, offsetOf, pickPath, pickPill, pickText,
	positionAt, record, redo, replaceRange, sliceDraft, textDraft, triggerIn, undo, withoutSent, type Draft, type DraftPart, type Edit, type EditKind, type FieldUnit, type History,
} from "./draft.ts";
import { when } from "./labels.ts";
import { Block, CodePreview, Following, ToolPreview, useOpened } from "./Preview.tsx";
import { linesOf } from "./previewText.ts";
import { snippetSource } from "./snippetForm.ts";
import { ConnectionCard, EmailCard, RefusedLine, MergeSlot, SignInLine, SplitCard, SwitchCard, type ConnectionActions, type EmailCardProps, type MergeProps, type SplitActions, type SwitchCardProps } from "./ApprovalCards.tsx";
import { endsStopped, isWaitingCard, waitingMessages } from "./chat.ts";
import { Icon, IconButton, type IconName } from "./Icon.tsx";
import { OfferAgain, OfferSlot, offerAnnouncement, offerState, type OfferProps } from "./Offer.tsx";
import { ProposalCard } from "./Proposal.tsx";
import { interleave, newlyNeedingYou, type PlacedWork, type WorkItem } from "./work.ts";

/** The text inside a Markdown node: a code block's code. */
type Hast = { type: string; value?: string; children?: Hast[] };
const hastText = (node: Hast | undefined): string => node?.type === "text" ? node.value ?? "" : (node?.children ?? []).map(hastText).join("");

// Links show their text and images their alt text: nothing in agent text can navigate or load. A code block is a
// preview row (Chat.md, "Chat previews"), drawn from its code's text; inline code is unchanged.
const MARKDOWN: Components = {
	a: ({ children }) => <>{children}</>,
	img: ({ alt }) => <>{alt ?? ""}</>,
	pre: ({ node }) => <CodePreview code={hastText(node as Hast | undefined).replace(/\n$/, "")} />,
};
/** In a plan, code starts open (D14). */
const MARKDOWN_OPEN: Components = { ...MARKDOWN, pre: ({ node }) => <CodePreview code={hastText(node as Hast | undefined).replace(/\n$/, "")} open /> };
const PLUGINS = [remarkGfm];

/** Agent text as Markdown; raw HTML in it stays text. `codeOpen`: its code blocks start open, as in a plan. */
export function AgentText({ text, codeOpen }: { text: string; codeOpen?: boolean }) {
	return (
		<div className="chat-prose">
			<Markdown remarkPlugins={PLUGINS} components={codeOpen ? MARKDOWN_OPEN : MARKDOWN} skipHtml={false}>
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
	/** M11a: an attached image's thumbnail and preview, from the Electron process; without it no image is drawn. */
	thumbs?: Thumbs;
	/** How many older rows the reducer dropped (chat.ts MAX_ROWS). */
	hidden?: number;
	mode: Mode;
	status: AgentStatus;
	onAnswer(id: string, answers: Record<string, string>): void;
	/** Send or Don't send, for an email's card. Without it, emails are records. */
	onEmail?: EmailCardProps["onAnswer"];
	/** A connection card's clicks. Without it, those cards are records. */
	connections?: ConnectionActions;
	/** A split card's click and reply. Without it, those cards are records. */
	splits?: SplitActions;
	/** The two buttons of a card about git. Without it, those cards are records. */
	onGit?: SwitchCardProps["onAnswer"];
	/** Why an answer was refused, by question or card id. */
	questionErrors?: Readonly<Record<string, string>>;
	/** M8c: proposal cards. Without onProposal, cards are records. */
	cards?: ProposalProps;
	/** M9b: Home's work rows, each after the row count it was placed at; never logged or sent to the agent. */
	work?: TranscriptWork;
	/** L34: counts the messages of the user's that the server accepted here: each brings the view back to its last row. */
	sent?: number;
	/** M10c: the project's commit offers, for a proposal row that names one, live or saved. */
	offers?: OfferProps;
	/** The project's merged clashes, for a card that names one, live or saved. */
	merges?: MergeProps;
	/** Draws the stored plan a notice names, live or saved. Without it, or without that plan, the notice is a plain line. */
	plans?: TranscriptPlans;
}

/** App's plan card for a plan's id; nothing when the project doesn't have it. `onSized`: its height changed by itself. */
export type TranscriptPlans = (planId: string, onSized: () => void) => ReactNode;

/** Home's work rows (M9b): where they sit, how App draws one, and what the status region says once. */
export interface TranscriptWork {
	placed: readonly PlacedWork[];
	/** The rows that need the user but wait in place for the conversation's turn to end. */
	held?: readonly string[];
	render(item: WorkItem): ReactNode;
	announce?: string;
	/** M9c: the row count the last gather placed its rows at, where "What now?" goes. */
	heading?: number;
	/** M9c: changes with each gather, which is announced and scrolled to once. */
	gathered?: number;
}

// One object, so a transcript with no refused answers doesn't look changed at each draw.
const NO_ERRORS: Readonly<Record<string, string>> = {};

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

export function Transcript({ rows, hidden = 0, mode, status, onAnswer, onEmail, connections, splits, onGit, questionErrors = NO_ERRORS, cards, work, offers, merges, thumbs, plans, sent = 0 }: TranscriptProps) {
	const scroller = useRef<HTMLDivElement>(null);
	// L11: whether the view follows its last row: a state, not a measurement. Only the user's own scrolling up stops it.
	const following = useRef(true);
	const top = useRef(0);
	const height = useRef(0);
	// While it follows, only the user moves the view up: the browser's own scroll anchoring, which moves it when rows above
	// go, is off. While it doesn't, anchoring keeps the reading position.
	const setFollowing = (el: HTMLElement, on: boolean) => {
		following.current = on;
		el.style.overflowAnchor = on ? "none" : "";
	};
	const pin = () => {
		const el = scroller.current;
		if (!el || !following.current) return;
		// The user scrolled up and this row came before the event that says so: by the content's last height, the view had
		// left the bottom.
		if (el.scrollTop < top.current && height.current - el.scrollTop - el.clientHeight >= 8 && el.scrollHeight >= height.current) setFollowing(el, false);
		else {
			setFollowing(el, true);
			el.scrollTop = el.scrollHeight;
		}
		top.current = el.scrollTop;
		height.current = el.scrollHeight;
	};
	const follow = () => {
		following.current = true;
		top.current = 0;
		pin();
	};
	// D16: a row the user opened (or showed all of) that pushes the end out of view stops the following, so the next row
	// can't pull the view away from it. One measurement, no scroll. Scrolling back to the end follows again (onScroll).
	const [rowsFollowing] = useState(() => ({
		opened() {
			const el = scroller.current;
			if (!el || !following.current || el.scrollHeight - el.scrollTop - el.clientHeight < 8) return;
			setFollowing(el, false);
			top.current = el.scrollTop;
			height.current = el.scrollHeight;
		},
	}));
	const [announcement, setAnnouncement] = useState("");
	const previous = useRef(status);

	// Announce a change of state once, never the streamed text. "Agent replied" only after a turn.
	useEffect(() => {
		const from = previous.current;
		previous.current = status;
		if (from === status) return;
		// Its card says what it waits for, below.
		if (status === "waiting" && waitingCard) return;
		if (status === "idle" && from !== "working" && from !== "waiting") return;
		// L29: a planner's end is said by its WorkerModal's header, on every tab, so not here too.
		if (status === "ended" && mode === "plan") return;
		const text = status === "idle" && endsStopped(rows) ? ANNOUNCE_STOPPED : ANNOUNCE[status];
		if (text) setAnnouncement(text);
	}, [status]);

	// A card that waits for the user's click is said once.
	const waitingCard = rows.findLast(isWaitingCard);
	const saidCard = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (!waitingCard || saidCard.current === waitingCard.id) return;
		saidCard.current = waitingCard.id;
		setAnnouncement(waitingCard.kind === "email" ? "An email is waiting for you" : waitingCard.kind === "split" ? "A split is waiting for you" : waitingCard.kind === "switch" ? "A switch to another branch is waiting for you" : "A settings change is waiting for you");
	}, [waitingCard]);
	// So is a merged clash's: the state says that it waits.
	const waitingMerge = rows.findLast((r) => r.kind === "pullFix" && merges?.fixes.some((fix) => fix.state === "ready" && fix.card === r.id))?.id;
	useEffect(() => { if (waitingMerge !== undefined) setAnnouncement("A merge is waiting for you"); }, [waitingMerge]);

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
		offerStates.current = new Map(shownOffers.filter((o) => ids.has(o.id)).map((o) => [o.id, offerState(o)]));
		if (!before) return;
		for (const offer of shownOffers) {
			const said = ids.has(offer.id) && before.has(offer.id) && before.get(offer.id) !== offerState(offer) ? offerAnnouncement(offer) : undefined;
			if (said) setAnnouncement(said);
		}
	}, [shownOffers]);

	// M11c: a command's end is said once; the rows already ended when the transcript opened, and those from its log, aren't.
	// L6: in a region of its own, so "Session ended" can't replace a failure; keyed by the runs, so the same words are said again.
	const [outcome, setOutcome] = useState<{ key: string; text: string }>();
	const commandsSaid = useRef<Set<string> | undefined>(undefined);
	useEffect(() => {
		const ended = rows.filter((r): r is Extract<ChatRow, { kind: "command" }> => r.kind === "command" && r.state !== "running");
		if (!commandsSaid.current) {
			commandsSaid.current = new Set(ended.map((r) => r.id));
			return;
		}
		const said = commandsSaid.current;
		const now = ended.filter((r) => !said.has(r.id));
		for (const row of now) said.add(row.id);
		const news = now.filter((r) => !r.replayed);
		if (news.length) setOutcome({ key: news.map((r) => r.id).join(), text: news.map((r) => commandEnded(r.name, r.state as "done")).join(" ") });
	}, [rows]);

	// L35: a message sent while a question is open waits behind it: said under it, and once in the status region.
	const waits = useMemo(() => waitingMessages(status === "waiting" ? rows : []), [rows, status]);
	const [lastWait, waitsFor] = [...waits].at(-1) ?? [];
	useEffect(() => {
		if (waitsFor !== undefined) setAnnouncement(messageWaits(waitsFor));
	}, [lastWait]);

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
	// L25: the one row that draws each offer's card: its first, or the first repeat when that one is among the rows no longer shown.
	const cardRows = useMemo(() => {
		const first = new Map<string, string>();
		for (const again of [false, true]) {
			for (const r of rows) if (r.kind === "proposal" && r.offer && (r.again !== undefined) === again && !first.has(r.offer)) first.set(r.offer, r.id);
		}
		return first;
	}, [rows]);
	/** The newest card of each merged clash. */
	const lastMerge = useMemo(() => new Map(rows.flatMap((r) => (r.kind === "pullFix" ? [[r.fix, r.id] as const] : []))), [rows]);
	const entries = useMemo(() => interleave(rows, hidden, placed ?? [], heading), [rows, hidden, placed, heading]);

	// M9c: a gather is said once, in Lokkit's words, and scrolls the transcript to the bottom once, without motion.
	const gathered = work?.gathered;
	useEffect(() => {
		if (gathered === undefined) return;
		const open = (placed ?? []).filter((p) => p.at === heading).length;
		if (open) setAnnouncement(whatNowAnnouncement(open));
	}, [gathered]);
	useLayoutEffect(() => {
		if (gathered === undefined) return;
		follow();
	}, [gathered]);

	// L34: a message the user sent was accepted: its row comes into view, and the view follows again.
	useLayoutEffect(() => {
		if (sent === 0) return;
		follow();
	}, [sent]);

	// M10b: a row that turns to need the user while the view is scrolled up: the view stays put and "needs you ↓"
	// points to it. Checked before the follow below, which only scrolls a view that follows.
	const [marker, setMarker] = useState<string>();
	const lastPlaced = useRef(placed);
	useLayoutEffect(() => {
		const before = lastPlaced.current;
		lastPlaced.current = placed;
		const key = before && placed ? newlyNeedingYou(before, placed, work?.held) : undefined;
		if (key !== undefined && !following.current) setMarker(key);
	}, [placed]);
	const toMarked = () => {
		const row = marker === undefined ? null : scroller.current?.querySelector(`[data-work="${CSS.escape(marker)}"]`);
		row?.firstElementChild?.scrollIntoView({ block: "nearest" });
		setMarker(undefined);
	};

	// Follow rows that are new or grew, and a new or moved work row, only while the view follows.
	useLayoutEffect(pin, [rows, status, placed, offers, questionErrors]);
	// L11: the pane changing size (the Composer growing, a banner, the window, being shown again) moves the bottom with no
	// scroll event, so the view is pinned again; without this, the next scroll event read as the user leaving the bottom.
	useEffect(() => {
		const el = scroller.current;
		if (!el) return;
		const sized = new ResizeObserver(pin);
		sized.observe(el);
		return () => sized.disconnect();
	}, []);
	const onScroll = () => {
		const el = scroller.current;
		// A hidden pane has no size, and says nothing about the user.
		if (!el || el.clientHeight === 0) return;
		if (el.scrollHeight - el.scrollTop - el.clientHeight < 8) {
			setFollowing(el, true);
			setMarker(undefined);
		} else if (el.scrollTop < top.current) setFollowing(el, false);
		top.current = el.scrollTop;
		height.current = el.scrollHeight;
	};

	const empty = rows.length === 0 && hidden === 0;
	return (
		<>
			<Following.Provider value={rowsFollowing}>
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
					<Row key={`${entry.row.kind}:${entry.row.id}`} row={entry.row} mode={mode} onAnswer={onAnswer} {...(onEmail ? { onEmail } : {})} {...(connections ? { connections } : {})} {...(splits ? { splits } : {})} {...(onGit ? { onGit } : {})} error={entry.row.kind === "question" || entry.row.kind === "email" || entry.row.kind === "connections" || entry.row.kind === "split" || entry.row.kind === "switch" ? questionErrors[entry.row.id] : undefined} status={status} cards={cards} offers={offers} {...(merges ? { merges } : {})} thumbs={thumbs} plans={plans} onSized={pin}
						{...(entry.row.kind === "pullFix" && lastMerge.get(entry.row.fix) === entry.row.id ? { last: true } : {})}
						{...(waits.has(entry.row.id) ? { waits: waits.get(entry.row.id)! } : {})}
						{...(entry.row.kind === "proposal" && entry.row.offer && cardRows.get(entry.row.offer) !== entry.row.id ? { repeat: true } : {})} />
				))}
				{status === "working" && <p className="chat-row chat-muted">working…</p>}
				{marker !== undefined && <button type="button" className="work-marker" onClick={toMarked}>needs you ↓</button>}
			</div>
			</Following.Provider>
			<div className="visually-hidden" role="status">
				{announcement}
			</div>
			<div className="visually-hidden" role="status">
				{outcome && <span key={outcome.key}>{outcome.text}</span>}
			</div>
		</>
	);
}

function Row({ row, mode, onAnswer, onEmail, connections, splits, onGit, error, status, cards, offers, merges, last = false, thumbs, plans, onSized, repeat, waits }: { merges?: MergeProps; last?: boolean; plans?: TranscriptPlans; onSized(): void; repeat?: true; waits?: "question" | "email"; row: ChatRow; mode: Mode; onAnswer: TranscriptProps["onAnswer"]; onEmail?: EmailCardProps["onAnswer"]; connections?: ConnectionActions; splits?: SplitActions; onGit?: SwitchCardProps["onAnswer"]; error?: string; status: AgentStatus; cards?: ProposalProps; offers?: OfferProps; thumbs?: Thumbs }) {
	switch (row.kind) {
		case "user":
			return row.attachments?.length
				? <SentMessage text={row.text} attachments={row.attachments} {...(thumbs ? { thumbs } : {})} {...(waits ? { waits } : {})} />
				: <div className="chat-row chat-user">{row.text}{waits && <MessageWaits behind={waits} />}</div>;
		case "agent":
			return (
				<div className="chat-row chat-agent">
					<AgentText text={row.text} />
				</div>
			);
		case "tool":
			return <ToolRow row={row} />;
		case "command":
			return <CommandRow row={row} />;
		case "question":
			return (
				<div className="chat-row">
					<QuestionCard id={row.id} questions={row.questions} answers={row.answers} withdrawn={row.withdrawn === true} {...(row.ended ? { ended: row.ended } : {})} onAnswer={onAnswer} error={error} />
				</div>
			);
		case "email":
			return <div className="chat-row"><EmailCard row={row} {...(onEmail ? { onAnswer: onEmail } : {})} {...(error ? { error } : {})} /></div>;
		case "connections":
			return <div className="chat-row"><ConnectionCard row={row} {...(connections ? { actions: connections } : {})} {...(error ? { error } : {})} /></div>;
		case "split":
			return <div className="chat-row"><SplitCard row={row} {...(splits ? { actions: splits } : {})} {...(error ? { error } : {})} /></div>;
		case "switch":
			return <div className="chat-row"><SwitchCard row={row} {...(onGit ? { onAnswer: onGit } : {})} {...(error ? { error } : {})} /></div>;
		case "pullFix":
			return merges ? <div className="chat-row"><MergeSlot id={row.id} fix={row.fix} last={last} merges={merges} /></div> : null;
		case "connectionsRefused":
			return <div className="chat-row"><RefusedLine row={row} /></div>;
		case "signIn":
			return <div className="chat-row"><SignInLine row={row} mode={mode} {...(connections ? { onSignIn: connections.onSignIn } : {})} /></div>;
		case "proposal":
			// M10c: a commit offer's card reads the offer's saved state, in live and saved transcripts alike.
			// L25: a repeat points to it; one drawn before repeats were told apart names no files, so its summary stands.
			if (row.offer && repeat && offers) return <div className="chat-row"><OfferAgain id={row.offer} files={row.again ?? offers.offers.find((o) => o.id === row.offer)?.files ?? []} /></div>;
			if (row.offer) return <div className="chat-row"><OfferSlot id={row.offer} summary={row.summary} offers={offers} /></div>;
			return (
				<div className="chat-row">
					<ProposalCard id={row.id} ui={row.ui} summary={row.summary} live={!row.settled && cards !== undefined && status !== "ended" && status !== "error"}
						enabled={status === "idle"} cli={cards?.cli ?? "claude"} lists={cards?.lists ?? {}} connected={cards?.connected ?? []}
						{...(cards?.plannerDefault ? { plannerDefault: cards.plannerDefault } : {})} {...(cards?.errors?.[row.id] ? { error: cards.errors[row.id] } : {})}
						onAction={(id, action) => cards?.onAction(id, action)} onDismiss={(id) => cards?.onDismiss(id)} />
				</div>
			);
		case "notice": {
			const plan = row.plan !== undefined ? plans?.(row.plan, onSized) : undefined;
			if (plan) return <div className="chat-row">{plan}</div>;
			return row.level === "error" ? (
				<p className="chat-row chat-notice error" role="alert">
					{row.text}
				</p>
			) : (
				<p className={`chat-row chat-notice chat-muted${row.id.startsWith("git-") ? " chat-git" : ""}`}>{row.text}</p>
			);
		}
	}
}

const messageWaits = (behind: "question" | "email") => `This message waits for your answer to the ${behind} above.`;
const MessageWaits = ({ behind }: { behind: "question" | "email" }) => <p className="chat-muted chat-waits">{messageWaits(behind)}</p>;

export { toolIcon } from "./Preview.tsx";

/** A tool call as a preview row (Chat.md, "Chat previews"). */
function ToolRow({ row }: { row: Extract<ChatRow, { kind: "tool" }> }) {
	return <div className="chat-tool"><ToolPreview row={row} /></div>;
}

/**
 * M11c: a command Lokkit ran, drawn as a tool line (Chat.md "Transcript: a command's row"): "/<name> ·
 * <state>", the reason in --danger when it failed, and its output, when there is any, as plain text: since the chat
 * previews (D15), an "Output" block that wraps, shows 14 of more than 16 lines, and copies in one click.
 */
function CommandRow({ row }: { row: Extract<ChatRow, { kind: "command" }> }) {
	const [open, setOpen] = useState(false);
	useOpened(open);
	const hint = useId();
	const line = (
		<>
			<span className="chat-tool-name">{`/${row.name}`}</span>
			<span className="chat-tool-state">{`· ${row.state === "running" ? "running…" : row.state}`}</span>
			{row.error && <span className="chat-command-error">{`· ${row.error}`}</span>}
		</>
	);
	if (!row.detail) return <div className="chat-tool"><p className={`chat-tool-line chat-command chat-tool-${row.state}`}>{line}</p></div>;
	return (
		<div className="chat-tool">
			<button type="button" className={`chat-tool-line chat-tool-${row.state}`} aria-expanded={open} aria-describedby={hint} onClick={() => setOpen(!open)}>
				{line}
			</button>
			<span id={hint} className="visually-hidden">{open ? "Hide output" : "Show output"}</span>
			{open && <div className="preview chat-command-output"><Block label="Output" lines={linesOf(row.detail)} copy={{ name: "Copy output", text: row.detail }} /></div>}
		</div>
	);
}

/** Section 1's cap on a user message, in UTF-8 bytes; the main process checks it again. */
export const MAX_MESSAGE_BYTES = 64 * 1024;

/** What a key in the Composer does: Enter sends, Shift+Enter adds a line, Escape stops a turn; never during IME composition. */
export function composerKey(key: { key: string; shiftKey: boolean; isComposing: boolean; keyCode?: number }, working: boolean, list = false): "send" | "stop" | "up" | "down" | "pick" | "close" | null {
	// keyCode 229: the key that ends a composition, which some IMEs report with isComposing false.
	if (key.isComposing || key.keyCode === 229) return null;
	// M11a: with the @ list open, Enter and Tab pick, never send; Escape closes it, never stops the turn.
	if (list) {
		if (key.key === "ArrowDown") return "down";
		if (key.key === "ArrowUp") return "up";
		if ((key.key === "Enter" && !key.shiftKey) || (key.key === "Tab" && !key.shiftKey)) return "pick";
		if (key.key === "Escape") return "close";
	}
	if (key.key === "Enter" && !key.shiftKey) return "send";
	if (key.key === "Escape" && working) return "stop";
	return null;
}

/**
 * The Composer's state for a status and the text typed so far. M11a: Send is on with text or with at
 * least one attachment, and off while a pasted image is still being saved.
 */
export function composerState(status: AgentStatus, text: string | Draft, error?: string, attached = 0, saving = false, unavailable = 0): { closed: boolean; working: boolean; canSend: boolean; problem?: string } {
	const draft = typeof text === "string" ? textDraft(text) : text;
	const closed = status === "starting" || status === "ended" || status === "error";
	const working = status === "working" || status === "waiting";
	// M11b: the text and each object's summary count; a skill the agent can't use keeps Send off.
	const tooLong = draftBytes(draft) > MAX_MESSAGE_BYTES;
	const problem = tooLong ? "This message is too long." : error;
	return { closed, working, canSend: !closed && (draftHasContent(draft) || attached > 0) && !tooLong && !saving && unavailable === 0, ...(problem ? { problem } : {}) };
}

/** Where an attached image's thumbnail comes from: the Electron process, as a data: URL, or null. */
export type Thumbs = (path: string, size: "pill" | "preview") => Promise<string | null>;

/**
 * M11a: an attached image, drawn small in its pill or as its preview. The renderer's only image: its
 * source is only what `thumbs` answered, and only an image data: URL; until then, and without
 * `thumbs`, nothing is drawn and the words stand alone.
 */
export function Thumb({ path, size, alt, thumbs }: { path: string; size: "pill" | "preview"; alt: string; thumbs: Thumbs }) {
	const src = useThumb(thumbs, path, size);
	return src ? <ThumbImage src={src} size={size} alt={alt} /> : null;
}

/** What `thumbs` answered for `path`: undefined until then, null for none (gone, or not an image), else an image data: URL. */
function useThumb(thumbs: Thumbs | undefined, path: string, size: "pill" | "preview"): string | null | undefined {
	const [src, setSrc] = useState<string | null | undefined>(undefined);
	useEffect(() => {
		if (!thumbs) return;
		let live = true;
		setSrc(undefined);
		thumbs(path, size).then((url) => live && setSrc(url?.startsWith("data:image/") ? url : null), () => live && setSrc(null));
		return () => {
			live = false;
		};
	}, [path, size, thumbs]);
	return src;
}

/** The one `img` in the renderer: drawn only for an image data: URL that `thumbs` answered. */
function ThumbImage({ src, size, alt }: { src: string; size: "pill" | "preview"; alt: string }) {
	return src.startsWith("data:image/") ? <img className={`attachment-thumb attachment-thumb-${size}`} src={src} alt={alt} /> : null;
}

/**
 * M11a: a sent message's row (Chat.md "Transcript: a sent message's pills and the image preview"):
 * its text, if any, then its pills, read-only. An image pill is a button that shows the preview under
 * the row; one that was gone at send, or whose file is gone now, reads "missing" and is text.
 */
export function SentMessage({ text, attachments, thumbs, open: initial, waits }: { text: string; attachments: readonly Attachment[]; thumbs?: Thumbs; open?: string; waits?: "question" | "email" }) {
	const [open, setOpen] = useState<string | undefined>(initial);
	const shown = attachments.find((a) => a.path === open && a.kind === "image" && !a.missing);
	return (
		<div className="chat-row chat-user">
			{text && <div className="chat-user-text">{text}</div>}
			<ul className="attachment-pills" aria-label="Attachments">
				{attachments.map((item) => (
					<SentPill key={item.path} item={item} {...(thumbs ? { thumbs } : {})} open={item.path === open}
						onToggle={() => setOpen((now) => (now === item.path ? undefined : item.path))} />
				))}
			</ul>
			{shown && thumbs && (
				<div className="attachment-preview">
					<Thumb path={shown.path} size="preview" alt={baseName(shown.path)} thumbs={thumbs} />
				</div>
			)}
			{waits && <MessageWaits behind={waits} />}
		</div>
	);
}

/** An attachment's kind: its thumbnail, or an icon (`src` null: it has no thumbnail; undefined: not yet), and the word as hidden text. */
function Kind({ kind, src }: { kind: Attachment["kind"]; src: string | null | undefined }) {
	return (
		<>
			{src ? <ThumbImage src={src} size="pill" alt="" /> : src === null && <Icon name={kind === "folder" ? "folder" : "file"} size="line" />}
			<span className="visually-hidden">{`${kind} · `}</span>
		</>
	);
}

/** The Composer's: it asks for the thumbnail itself. */
function DraftKind({ item, thumbs }: { item: DraftAttachment; thumbs?: Thumbs }) {
	const asked = item.kind === "image" ? thumbs : undefined;
	const src = useThumb(asked, item.path, "pill");
	return <Kind kind={item.kind} src={asked ? src : null} />;
}

function SentPill({ item, thumbs, open, onToggle }: { item: Attachment; thumbs?: Thumbs; open: boolean; onToggle(): void }) {
	const button = item.kind === "image" && !item.missing && thumbs !== undefined;
	const src = useThumb(button ? thumbs : undefined, item.path, "pill");
	const missing = item.missing === true || (button && src === null);
	const words = (
		<>
			<Kind kind={item.kind} src={missing || !button ? null : src} />
			<span className="attachment-words">
				<span className="attachment-name">{baseName(item.path)}</span>
				{missing && <>{" · "}<span>missing</span></>}
			</span>
		</>
	);
	if (missing) return <li className="attachment-pill attachment-missing" title={item.path}>{words}</li>;
	if (!button) return <li className="attachment-pill" title={item.path}>{words}</li>;
	return (
		<li className="attachment-item">
			<button type="button" className="attachment-pill attachment-open" title={item.path} aria-expanded={open} onClick={onToggle}>
				{words}
			</button>
		</li>
	);
}

/**
 * M11a: the Composer's pills (Chat.md "Composer: pills, Attach…, paste and drop"): inset, each its
 * kind's icon or an image's thumbnail, then its name; its full path in `title`; Remove by name.
 */
export function AttachmentPills({ items, thumbs, onRemove, saving = 0, dragging = false }: {
	items: readonly DraftAttachment[]; thumbs?: Thumbs; onRemove?(index: number): void; saving?: number; dragging?: boolean;
}) {
	return (
		<ul className="attachment-pills" aria-label="Attachments">
			{items.map((item, i) => (
				<li key={item.path} className="attachment-pill" title={item.path}>
					<DraftKind item={item} {...(thumbs ? { thumbs } : {})} />
					<span className="attachment-words"><span className="attachment-name">{item.name}</span></span>
					{/* The empty title keeps the pill's path from showing beside the button's own tooltip. */}
					{onRemove && <IconButton icon="x" name={`Remove ${item.name}`} small className="attachment-remove" title="" onClick={() => onRemove(i)} />}
				</li>
			))}
			{Array.from({ length: saving }, (_, i) => (
				<li key={`saving-${i}`} className="attachment-pill" aria-busy="true">
					<span className="attachment-words"><span className="attachment-kind">image</span>{" · saving…"}</span>
				</li>
			))}
			{dragging && <li className="attachment-drop">Drop to attach</li>}
		</ul>
	);
}

/** M11a: a chat column's drop target. Only a drag that carries files is taken; it then never opens the file. */
export function dropZone(onFiles: (items: DroppedItem[]) => void, onDragging: (over: boolean) => void, onLink: () => void = () => {}) {
	const link = (event: DragEvent<HTMLElement>) => isLinkDrop(event.dataTransfer?.types ?? []);
	const files = (event: DragEvent<HTMLElement>) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
	return {
		onDragEnter: (event: DragEvent<HTMLElement>) => {
			if (!files(event)) return;
			event.preventDefault();
			onDragging(true);
		},
		onDragOver: (event: DragEvent<HTMLElement>) => {
			// L17: taken, so that the drop comes here and can say why it attaches nothing; the browser would put its text in the field.
			if (!files(event)) return link(event) ? event.preventDefault() : undefined;
			event.preventDefault();
			event.dataTransfer.dropEffect = "copy";
		},
		onDragLeave: (event: DragEvent<HTMLElement>) => {
			if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onDragging(false);
		},
		onDrop: (event: DragEvent<HTMLElement>) => {
			if (!files(event) && !link(event)) return;
			event.preventDefault();
			onDragging(false);
			const items = droppedItems(event.dataTransfer);
			if (items.length === 0 && link(event)) onLink();
			else onFiles(items);
		},
	};
}

/** M11a: what a Composer that takes attachments is given by its owner, who holds the list. */
export interface ComposerAttachments {
	attached: readonly DraftAttachment[];
	onAttached(next: DraftAttachment[]): void;
	/** Attach: the native dialog, through the owner. */
	onAttach(): void;
	/** Pasted files and images. */
	onFiles(items: DroppedItem[]): void;
	/** A drag with files is over the column. */
	dragging?: boolean;
	/** Pasted images still being saved. */
	saving?: number;
	/** Why the last attachment was refused. */
	error?: string;
	thumbs?: Thumbs;
}

/** M11a: the @ list's search: the project's files, or a session's own folder (a Build's worktree). */
export interface ComposerMentions {
	search(query: string): Promise<FileSearchResult>;
}

/** M11b: the @ list's plans, conversations and Builds, and how a pick asks for its snapshot. */
export interface ComposerObjects {
	items: readonly ObjectItem[];
	snapshot(kind: ObjectKind, id: string): Promise<SnapshotResult>;
}

/** The option's DOM id: its place in the list, so an opaque id never has to be a valid one. */
const optionId = (list: string, index: number) => `${list}-${index}`;

/**
 * M11a/M11b: the @ and / lists (Chat.md "MentionList: grouped @ and / lists"): a float pane above the
 * Composer, its options in named groups. Focus stays in the field, which names the active option; each
 * option reads "<label>, <detail>".
 */
export function MentionList({ id, trigger, groups, more, active, onActive, onPick, shared, few }: {
	id: string; trigger: "@" | "/"; groups: readonly MentionGroup[]; more: boolean; active: string; onActive(id: string): void; onPick(hit: MentionHit): void;
	/** M11c: the shared-name line, last; with it no option is active until the user moves. */
	shared?: string;
	/** The most options each group shows; left out, all of them. */
	few?: number;
}) {
	const pane = useRef<HTMLDivElement>(null);
	// The bare composer sits mid-window: the list never grows past the room above it.
	useLayoutEffect(() => {
		const element = pane.current;
		const composer = element?.offsetParent;
		if (element && composer) element.style.maxHeight = `min(var(--size-menu-max), ${Math.floor(composer.getBoundingClientRect().top) - 24}px)`;
	});
	let index = 0;
	const empty = groups.every((group) => group.hits.length === 0 && !group.note);
	return (
		<div ref={pane} className="mention-list">
			{!empty && (
				<div id={id} className="mention-options" role="listbox" aria-label={trigger === "@" ? "Files and Lokkit items" : "Snippets, commands, skills and actions"}>
					{groups.map((group, g) => (
						<div key={group.label} className="mention-group" role="group" aria-labelledby={`${id}-g${g}`}>
							<p id={`${id}-g${g}`} className="mention-heading" role="presentation">{groupHeading(group, few)}</p>
							{/* M11c: a group's own state is text inside it, never an option; the other groups stay usable. */}
							{group.status && group.note && <p className="mention-line">{group.note}</p>}
							{shownHits(group, few).map((hit) => {
								const at = index++;
								return (
									<div key={hit.id} id={optionId(id, at)} className="mention-option" role="option" aria-selected={hit.id === active} aria-label={hit.name}
										onMouseDown={(event) => event.preventDefault()} onMouseMove={() => hit.id !== active && onActive(hit.id)} onClick={() => onPick(hit)}>
										<span className={hit.type === "path" ? "mention-path" : hit.type === "command" ? "mention-name mention-command" : "mention-name"}>{hit.type === "path" ? <bdi>{hit.label}</bdi> : hit.label}</span>
										{hit.detail && <span className="mention-kind">{hit.detail}</span>}
									</div>
								);
							})}
							{!group.status && group.note && <p className="mention-line">{group.note}</p>}
						</div>
					))}
				</div>
			)}
			{empty && <p className="mention-line">{trigger === "@" ? NOTHING_MATCHES : NO_SLASH}</p>}
			{more && few === undefined && <p className="mention-line">{MORE_MATCH}</p>}
			{shared && <p className="mention-line">{shared}</p>}
		</div>
	);
}

/**
 * M11b: a skill or object in the field (Chat.md "Composer: the field with inline pills"): one unit
 * the caret steps over, its kind first, in words. A skill is text; an object's name and status are
 * one button that opens its snapshot.
 */
export function InlinePill({ part, unavailable = false, onPreview }: { part: Exclude<DraftPart, { type: "text" }>; unavailable?: boolean; onPreview?(button: HTMLButtonElement): void }) {
	if (part.type === "skill") {
		const { skill } = part;
		return (
			<span className="inline-pill" contentEditable={false} data-pill="" title={skill.source === "lokkit" ? `${skill.name} · Lokkit` : `${skill.name} · ${SOURCE_WORDS[skill.source]} · ${skill.location}`}>
				<span className="inline-pill-kind">skill</span>{" · "}<span className="inline-pill-name">{skill.name}</span>{" · "}
				{unavailable ? <span className="inline-pill-off">unavailable</span> : <span className="inline-pill-kind">{SOURCE_WORDS[skill.source]}</span>}
			</span>
		);
	}
	const { snapshot } = part;
	return (
		<span className="inline-pill" contentEditable={false} data-pill="" title={snapshot.name}>
			{/* L8: the button says its kind itself, as it can be focused on its own; read with the field, the kind is said once. */}
			<span className="inline-pill-kind" aria-hidden="true">{OBJECT_WORDS[snapshot.kind]}</span><span aria-hidden="true">{" · "}</span>
			<button type="button" className="inline-pill-open" aria-label={`${OBJECT_WORDS[snapshot.kind]} ${snapshot.name}`} aria-description={snapshot.status} onClick={(event) => onPreview?.(event.currentTarget)}>
				<span className="inline-pill-name">{snapshot.name}</span>{" · "}{snapshot.status}
			</button>
		</span>
	);
}

/** M11b: an object pill's snapshot, exactly as the agent gets it (Chat.md "Composer: the object preview"). */
export function SnapshotPreview({ snapshot, onClose }: { snapshot: ObjectSnapshot; onClose(): void }) {
	const dialog = useRef<HTMLDialogElement>(null);
	const close = useRef<HTMLButtonElement>(null);
	const heading = useId();
	useEffect(() => {
		const element = dialog.current;
		if (element && !element.open) element.showModal?.();
		close.current?.focus();
	}, []);
	const kind = OBJECT_WORDS[snapshot.kind];
	return (
		<dialog ref={dialog} className="dialog snapshot-preview" aria-labelledby={heading} onCancel={(event) => {
			event.preventDefault();
			onClose();
		}}>
			<h2 id={heading} className="dialog-title">{`${kind[0]!.toUpperCase()}${kind.slice(1)}: ${snapshot.name}`}</h2>
			<p className="muted dialog-help">{`As of ${when(snapshot.at)}.`}</p>
			<p className="snapshot-summary">{snapshot.summary}</p>
			{snapshot.shortened && <p className="muted dialog-help">Shortened to fit.</p>}
			<p className="muted dialog-help">Lokkit sends this to the agent as data, as it was then. Pick it again to refresh.</p>
			<div className="dialog-actions">
				<button ref={close} type="button" className="button button-small" onClick={onClose}>Close</button>
			</div>
		</dialog>
	);
}

/** M11b: the Composer's field, as its owner focuses it. */
export interface FieldHandle {
	focus(): void;
	/** Replaces the draft with `text`, as one step Undo takes back, and puts the caret at its end. */
	fill(text: string): void;
	/** Puts `text` after the draft, on a line of its own, as one step Undo takes back, and the caret at its end. */
	append(text: string): void;
	/** M11c: Save as Snippet's text: the selection, or the whole draft when nothing is selected; pills left out. */
	snippetText(): string;
}

/** M11c: the user's snippets, for the / list: their names, then one's text, read fresh at pick. */
export interface ComposerSnippets {
	list(): Promise<SnippetListResult>;
	read(name: string): Promise<SnippetRead>;
}

/**
 * M11c: the live session's own commands. `session` names the session they belong to, so a new one is
 * listed afresh; `prompts` false (a worker's Chat tab) leaves out the commands that need arguments.
 */
export interface ComposerCommands {
	session: string;
	/** The session's agent's name, as in "Claude Code commands". */
	agent: string;
	list(): Promise<CommandListResult>;
	run(id: string, args: Record<string, string>): Promise<CommandRunResult>;
	prompts?: boolean;
}

/** M11b: the active agent's skills, to flag the picked ones it can't use. `agent` is its name, and changes with it. */
export interface ComposerSkills {
	agent: string;
	list(): Promise<SkillListResult>;
}

export interface ComposerProps {
	/** The agent's name, as in "Message Claude Code…". */
	agent: string;
	status: AgentStatus;
	error?: string;
	/**
	 * M11b: the draft and the paths attached. A promise answers whether the server took the message:
	 * only then is what was sent cleared, so anything typed meanwhile stays.
	 */
	onSend(draft: Draft, paths: string[]): void | Promise<boolean>;
	onStop(): void;
	/** M11a: the message's attachments, held by the owner. Without them the Composer is text only. */
	attachments?: ComposerAttachments;
	/** The panel focuses the field when it's activated (task 11). */
	fieldRef?: Ref<FieldHandle>;
	/** M10a: the field's placeholder; "Message <agent>…" when left out. */
	placeholder?: string;
	/** M10a: the agent picker, at the composer's lower left with Send at its lower right. */
	picker?: ReactNode;
	/** M10a/M11b: a kept draft. Given, the field shows it and the owner clears what it sent. */
	draft?: Draft;
	onDraft?(next: Draft): void;
	/** L10: the draft or the agent changed, so the owner drops its earlier refusals (`error`, `attachments.error`). */
	onEdited?(): void;
	/** M10a: a start is pending: Send reads "Starting…". */
	busy?: boolean;
	/** The message can't go anywhere yet: Send and Return do nothing, and the field stays editable. */
	hold?: boolean;
	/** M11a: the @ list's search. Without it, @ is plain text. */
	mentions?: ComposerMentions;
	/** M11b: the active agent's skills. */
	skills?: ComposerSkills;
	/** M11b: picked skills the server said the agent can't use. */
	unavailable?: readonly string[];
	/** M11b: the @ list's plans, conversations and Builds. */
	objects?: ComposerObjects;
	/** M11b: Lokkit's actions available here, for the / list. */
	actions?: readonly ComposerAction[];
	/** M11c: the user's snippets, for the / list. */
	snippets?: ComposerSnippets;
	/** M11c: the live session's own commands, for the / list. */
	commands?: ComposerCommands;
	/** L1: once the session has ended: its line, and Resume when a saved conversation can continue. The draft stays. */
	ended?: { line: string; resume?: { busy: boolean; error?: string; onResume(): void } };
	/** M11c: opens a new snippet in Settings with this text; given, "Save as Snippet…" is the last action in the / list. */
	onSaveSnippet?(text: string): void;
	/** The square's name and tooltip: "Stop this turn" in the worker window, "Stop" elsewhere. */
	stopName?: string;
}

// ── M11b: the field's DOM, read as draft positions (draft.ts) ──

function fieldUnits(field: HTMLElement): FieldUnit[] {
	return Array.from(field.childNodes, (node): FieldUnit =>
		node.nodeType === 3 ? { kind: "text", length: (node as Text).data.length } : (node as Element).hasAttribute?.("data-pill") ? { kind: "pill" } : { kind: "tail" });
}

function domOffset(field: HTMLElement, node: Node, offset: number, side: "before" | "after"): number {
	const units = fieldUnits(field);
	if (node === field) return offsetOf(units, offset, "before");
	let child = node;
	while (child.parentNode && child.parentNode !== field) child = child.parentNode;
	const index = Array.prototype.indexOf.call(field.childNodes, child);
	return offsetOf(units, index, child.nodeType === 3 ? offset : side);
}

function readSelection(field: HTMLElement): { start: number; end: number } | null {
	const selection = field.ownerDocument.getSelection();
	if (!selection || selection.rangeCount === 0) return null;
	const range = selection.getRangeAt(0);
	if (!field.contains(range.startContainer) || !field.contains(range.endContainer)) return null;
	return { start: domOffset(field, range.startContainer, range.startOffset, "before"), end: domOffset(field, range.endContainer, range.endOffset, "after") };
}

function placeCaret(field: HTMLElement, offset: number) {
	const selection = field.ownerDocument.getSelection();
	if (!selection) return;
	const at = positionAt(fieldUnits(field), offset);
	if ("child" in at) selection.collapse(field.childNodes[at.child]!, at.local);
	else selection.collapse(field, at.between);
}

/**
 * L16: Edit → Undo and Redo, for the field with focus. The Composer's field is drawn from its draft, so the
 * browser has no history of it: it takes the browser's own event for the step and undoes its draft. Any other
 * field leaves the event alone, and the browser undoes there.
 */
export function editStep(way: "undo" | "redo"): void {
	const step = new InputEvent("beforeinput", { inputType: way === "undo" ? "historyUndo" : "historyRedo", bubbles: true, cancelable: true });
	if (document.activeElement?.dispatchEvent(step)) document.execCommand(way);
}

export function Composer({ agent, status, error, onSend, onStop, fieldRef, placeholder, picker, draft: held, onDraft, onEdited, busy = false, hold = false, attachments, mentions, skills, unavailable, objects, actions: given, snippets, commands, ended, onSaveSnippet, stopName = "Stop" }: ComposerProps) {
	const [own, setOwn] = useState<Draft>(EMPTY_DRAFT);
	const draft = held ?? own;
	const latest = useRef(draft);
	latest.current = draft;
	const setDraft = (next: Draft) => {
		latest.current = next;
		if (onDraft) onDraft(next);
		else setOwn(next);
	};
	const root = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLDivElement>(null);
	const errorId = useId();
	const attached = attachments?.attached ?? [];
	const saving = attachments?.saving ?? 0;
	const [pending, setPending] = useState(false);

	// M11b: the selection as draft positions, the IME, and Lokkit's own undo.
	const [sel, setSel] = useState<{ start: number; end: number } | null>(null);
	const [composing, setComposing] = useState(false);
	const composingNow = useRef(false);
	const composeAt = useRef<{ start: number; end: number } | null>(null);
	const lastCaret = useRef(0);
	// M11c: the last selection in the field, kept after it loses focus (a menu click), for Save as Snippet.
	const lastRange = useRef<{ start: number; end: number } | null>(null);
	const history = useRef<History>(EMPTY_HISTORY);
	const place = useRef<number | null>(null);
	const refocus = useRef(false);
	const [placed, setPlaced] = useState(0);
	// A new key rebuilds the field from the draft: after an IME composition, whose text the browser wrote itself.
	const [epoch, setEpoch] = useState(0);

	// M11a/M11b: the trigger the caret ends: @ for files and Lokkit items, / for skills and actions. Escape closes it until the caret leaves it.
	const shut = status === "starting" || status === "ended" || status === "error";
	const atOn = mentions !== undefined || objects !== undefined;
	// M11c: Save as Snippet… is the last action where Settings can open: the whole draft (the token gone) as text.
	const saveSnippet = useRef(onSaveSnippet);
	saveSnippet.current = onSaveSnippet;
	const actions = onSaveSnippet ? [...(given ?? []), { id: "snippet" as const, run: () => saveSnippet.current?.(snippetSource(latest.current)) }] : given;
	const slashOn = skills !== undefined || (actions?.length ?? 0) > 0 || snippets !== undefined || commands !== undefined;
	const trigger = !shut && sel && sel.start === sel.end ? triggerIn(draft, sel.end, composing) : null;
	const token = trigger && (trigger.trigger === "@" ? atOn : slashOn) ? trigger : null;
	const [dismissed, setDismissed] = useState<number | null>(null);
	// M11c: a snippet's read or a command's run in flight: the list closes, and a second pick, Enter or Send waits for it.
	const [inFlight, setInFlight] = useState(false);
	const flying = useRef(false);
	const open = token && token.start !== dismissed && !inFlight ? token : null;
	useEffect(() => {
		if (!token) setDismissed(null);
	}, [token === null]);

	// M11b: the agent's skills: read when a / list opens, when the agent changes, and while a picked skill needs checking.
	const skillIds = [...new Set(draft.flatMap((part) => (part.type === "skill" ? [part.skill.id] : [])))];
	const [skillList, setSkillList] = useState<{ agent: string; hits: readonly SkillHit[] } | null>(null);
	const listSkills = useRef(skills?.list);
	listSkills.current = skills?.list;
	// A skill picked again after the server refused it is checked afresh: the refusal no longer marks it.
	const refusedKey = unavailable?.join(",") ?? "";
	const [repicked, setRepicked] = useState<ReadonlySet<string>>(() => new Set());
	useEffect(() => setRepicked(new Set()), [refusedKey]);
	const slashAt = open?.trigger === "/" ? open.start : -1;
	// M11c: a failed skills read leaves the Skills group out of the / list, the other groups shown; picked skills aren't marked by it.
	const [skillsFailed, setSkillsFailed] = useState("");
	const listKey = skills && (skillIds.length || slashAt >= 0) ? `${skills.agent}\0${[...skillIds].sort().join(",")}\0${refusedKey}\0${slashAt}` : "";
	useEffect(() => {
		if (!listKey || !listSkills.current || !skills) return;
		let live = true;
		const forAgent = skills.agent;
		setSkillsFailed("");
		listSkills.current().then((result) => {
			if (!live) return;
			if (result.ok) setSkillList({ agent: forAgent, hits: result.skills });
			else setSkillsFailed(listKey);
		}, () => live && setSkillsFailed(listKey));
		return () => {
			live = false;
		};
	}, [listKey]);

	// M11c: the snippets and the agent's commands, read afresh each time a / list opens, each on its own.
	const [snippetList, setSnippetList] = useState<{ at: number; state: GroupState<SnippetItem> } | null>(null);
	const listSnippets = useRef(snippets?.list);
	listSnippets.current = snippets?.list;
	useEffect(() => {
		if (slashAt < 0 || !listSnippets.current) return setSnippetList(null);
		let live = true;
		const at = slashAt;
		setSnippetList({ at, state: "loading" });
		listSnippets.current().then((result) => {
			if (live) setSnippetList({ at, state: result.ok ? result.snippets.map((s) => ({ name: s.name, revision: s.revision })) : "error" });
		}, () => live && setSnippetList({ at, state: "error" }));
		return () => {
			live = false;
		};
	}, [slashAt, snippets !== undefined]);
	const [commandList, setCommandList] = useState<{ key: string; state: GroupState<CommandInfo> | "idle-only" } | null>(null);
	const listCommands = useRef(commands?.list);
	listCommands.current = commands?.list;
	const idle = status === "idle";
	const commandKey = commands && slashAt >= 0 ? `${commands.session}\0${commands.agent}\0${slashAt}\0${idle}\0${commands.prompts !== false}` : "";
	useEffect(() => {
		if (!commandKey || !listCommands.current) return setCommandList(null);
		// Commands run only when the agent is idle: while it works the group says so, and nothing is asked.
		if (!idle) return setCommandList({ key: commandKey, state: "idle-only" });
		let live = true;
		const key = commandKey;
		const prompts = commands?.prompts !== false;
		setCommandList({ key, state: "loading" });
		listCommands.current().then((result) => {
			if (!live) return;
			if (!result.ok) return setCommandList({ key, state: "error" });
			setCommandList({ key, state: !result.idle ? "idle-only" : result.commands.filter((c) => prompts || c.args.length === 0) });
		}, () => live && setCommandList({ key, state: "error" }));
		return () => {
			live = false;
		};
	}, [commandKey]);
	const known = skillList !== null && skillList.agent === skills?.agent ? skillList.hits : null;
	const knownIds = known && new Set(known.map((skill) => skill.id));
	const refused = new Set((unavailable ?? []).filter((id) => !repicked.has(id)));
	const off = new Set(skillIds.filter((id) => refused.has(id) || (knownIds !== null && !knownIds.has(id))));
	const offName = draft.find((part) => part.type === "skill" && off.has(part.skill.id));
	const offLine = offName?.type === "skill" ? `${offName.skill.name} isn't available to ${skills?.agent ?? agent}. Remove it or pick it again to send.` : undefined;
	// Why an object's pick failed: it left the project. Cleared by the next edit.
	const [pickError, setPickError] = useState<string>();
	const { closed, working, canSend: complete, problem } = composerState(status, draft, offLine ?? error ?? pickError ?? attachments?.error, attached.length, saving > 0, off.size);
	const canSend = complete && !hold;
	// L10: another agent, or other attachments: what was refused before says nothing about the message as it is now.
	const who = skills?.agent ?? agent;
	const attachedKey = attached.map((a) => a.path).join("\0");
	const seen = useRef({ who, attachedKey });
	useEffect(() => {
		const before = seen.current;
		seen.current = { who, attachedKey };
		if (before.who === who && before.attachedKey === attachedKey) return;
		setPickError(undefined);
		if (before.who !== who) onEdited?.();
	}, [who, attachedKey]);
	const commit = (next: Draft, caret: number) => {
		if (next !== latest.current) onEdited?.();
		setDraft(next);
		setPickError(undefined);
		place.current = caret;
		lastCaret.current = caret;
		lastRange.current = { start: caret, end: caret };
		setSel({ start: caret, end: caret });
		setPlaced((n) => n + 1);
	};
	const apply = (edit: Edit, kind: EditKind, from: number) => {
		history.current = record(history.current, { draft: latest.current, caret: from }, kind, edit.caret);
		commit(edit.draft, edit.caret);
	};
	const step = (way: "undo" | "redo") => {
		const done = (way === "undo" ? undo : redo)(history.current, { draft: latest.current, caret: lastCaret.current });
		if (!done) return;
		history.current = done.history;
		commit(done.state.draft, done.state.caret);
	};
	useLayoutEffect(() => {
		const element = field.current;
		const at = place.current;
		if (!element || at === null) return;
		place.current = null;
		if (refocus.current) {
			refocus.current = false;
			element.focus();
		}
		if (element.ownerDocument.activeElement === element) placeCaret(element, Math.min(at, draftLength(latest.current)));
	}, [placed, epoch]);
	const fill = useRef<(text: string) => void>(() => {});
	fill.current = (text) => {
		if (closed) return;
		refocus.current = true;
		apply({ draft: [...textDraft(text)], caret: text.length }, "other", lastCaret.current);
	};
	const append = useRef<(text: string) => void>(() => {});
	// Also while the conversation starts: the draft keeps it.
	append.current = (text) => {
		const draft = latest.current, end = draftLength(draft);
		refocus.current = true;
		apply(insertText(draft, end, end, end && !draftClipboard(draft).endsWith("\n") ? `\n${text}` : text), "other", lastCaret.current);
	};
	useImperativeHandle(fieldRef, () => ({
		append: (text) => append.current(text),
		fill: (text) => fill.current(text),
		focus: () => {
			const element = field.current;
			if (!element) return;
			element.focus();
			placeCaret(element, Math.min(lastCaret.current, draftLength(latest.current)));
		},
		snippetText: () => {
			const range = lastRange.current;
			const draft = latest.current;
			return snippetSource(range && range.start !== range.end ? sliceDraft(draft, range.start, range.end) : draft);
		},
	}), []);
	useEffect(() => {
		const changed = () => {
			const element = field.current;
			if (!element || composingNow.current || element.ownerDocument.activeElement !== element) return;
			const now = readSelection(element);
			if (!now) return;
			lastCaret.current = now.end;
			lastRange.current = now;
			setSel((old) => (old && old.start === now.start && old.end === now.end ? old : now));
		};
		document.addEventListener("selectionchange", changed);
		return () => document.removeEventListener("selectionchange", changed);
	}, []);

	// Every edit is the draft's: the browser's own is cancelled, so typed, dropped or pasted text is only ever text.
	const input = useRef<(event: InputEvent) => void>(() => {});
	input.current = (event) => {
		if (event.isComposing || event.inputType === "insertCompositionText") return;
		event.preventDefault();
		const element = field.current;
		if (!element || closed) return;
		const target = event.getTargetRanges?.()[0];
		const range = (event.inputType === "insertReplacementText" || event.inputType === "insertFromDrop") && target
			? { start: domOffset(element, target.startContainer, target.startOffset, "before"), end: domOffset(element, target.endContainer, target.endOffset, "after") }
			: readSelection(element);
		if (!range) return;
		const { start, end } = range;
		const now = latest.current;
		switch (event.inputType) {
			case "insertText":
				if (event.data) apply(insertText(now, start, end, event.data), "type", end);
				return;
			case "insertLineBreak":
			case "insertParagraph":
				return apply(insertText(now, start, end, "\n"), "type", end);
			case "insertReplacementText":
			case "insertFromDrop":
			case "insertFromPaste":
			case "insertFromYank": {
				// A dropped file is the column's to attach, never its name as text.
				if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
				const text = event.dataTransfer?.getData("text/plain") || event.data;
				if (text) apply(insertText(now, start, end, text), "other", end);
				return;
			}
			case "deleteContentBackward":
				return apply(deleteBackward(now, start, end), "delete", end);
			case "deleteContentForward":
				return apply(deleteForward(now, start, end), "delete", end);
			case "deleteWordBackward":
				return apply(deleteBack(now, start, end, "word"), "other", end);
			case "deleteSoftLineBackward":
			case "deleteHardLineBackward":
				return apply(deleteBack(now, start, end, "line"), "other", end);
			case "deleteWordForward":
				return apply(deleteWordForward(now, start, end), "other", end);
			case "deleteSoftLineForward":
			case "deleteHardLineForward":
				return apply(deleteLineForward(now, start, end), "other", end);
			case "deleteByCut":
				return apply(replaceRange(now, start, end, EMPTY_DRAFT), "other", end);
			case "historyUndo":
				return step("undo");
			case "historyRedo":
				return step("redo");
		}
	};
	useEffect(() => {
		const element = field.current;
		if (!element) return;
		const before = (event: Event) => input.current(event as InputEvent);
		// Anything the browser still changed by itself is drawn again from the draft.
		const after = () => {
			if (composingNow.current) return;
			refocus.current = element.ownerDocument.activeElement === element;
			place.current = lastCaret.current;
			setEpoch((n) => n + 1);
		};
		element.addEventListener("beforeinput", before);
		element.addEventListener("input", after);
		return () => {
			element.removeEventListener("beforeinput", before);
			element.removeEventListener("input", after);
		};
	}, [epoch]);

	// The lists: the newest search's answer only, the last results kept while one is pending.
	const listId = useId();
	const [found, setFound] = useState<FileSearchResult>();
	const [active, setActive] = useState("");
	// A new list, or a new query, starts at its first option.
	useEffect(() => setActive(""), [open ? `${open.trigger}${open.start}:${open.query}:${open.scope ?? ""}` : ""]);
	const asked = useRef(0);
	const search = useRef(mentions?.search);
	search.current = mentions?.search;
	const fileQuery = open?.trigger === "@" && !open.scope && mentions ? `${open.start}:${open.query}` : undefined;
	useEffect(() => {
		const ask = ++asked.current;
		if (fileQuery === undefined || !search.current || !open) return setFound(undefined);
		search.current(open.query).then((result) => {
			if (ask === asked.current) setFound(result);
		}, () => {});
	}, [fileQuery]);
	const list = !open ? null
		: open.trigger === "@" ? (fileQuery !== undefined && found === undefined ? null : atGroups(open.query, open.scope, found, objects?.items ?? []))
		: slashGroups(open.query, !skills ? [] : known ?? (skillsFailed === listKey ? [] : "loading"), actions ?? [], {
			...(snippets ? { snippets: snippetList?.at === open.start ? snippetList.state : "loading" } : {}),
			...(commands ? { commands: { agent: commands.agent, state: commandList?.key === commandKey ? commandList.state : (idle ? "loading" : "idle-only") } } : {}),
		});
	const listOpen = list !== null;
	const few = open?.trigger === "/" && open.query === "" ? firstFew(window.innerHeight) : undefined;
	const all = list ? list.groups.flatMap((group) => group.hits) : [];
	const hits = list ? list.groups.flatMap((group) => shownHits(group, few)) : [];
	// M11c: in a / list, a first option that shares its name is never active by itself (attach.ts activeHit).
	const slashList = open?.trigger === "/";
	const current = activeHit(hits, active, slashList, all);
	const activeIndex = current ? hits.indexOf(current) : -1;
	const shared = slashList && !current ? sharedNote(hits, all) : undefined;
	useEffect(() => {
		if (activeIndex >= 0) document.getElementById(optionId(listId, activeIndex))?.scrollIntoView?.({ block: "nearest" });
	}, [activeIndex, hits.length]);
	// M11c: what the status region says once: an insert, a run, a confirmation asked for.
	const [said, setSaid] = useState("");
	// A new list says its own count; what was said before it is cleared, never repeated after.
	useEffect(() => {
		if (open) setSaid("");
	}, [open ? open.start : -1]);
	const settle = () => {
		flying.current = false;
		setInFlight(false);
	};
	const takeOff = () => {
		flying.current = true;
		setInFlight(true);
	};
	// A snippet: read fresh, then its text in place of the token as one edit, if the draft, the token
	// and the snippet are all as they were. Nothing in it is a trigger, and nothing is sent.
	const pickSnippet = (item: SnippetItem, at: NonNullable<typeof open>) => {
		if (!snippets) return;
		const before = latest.current;
		takeOff();
		snippets.read(item.name).then((result) => {
			const now = triggerIn(latest.current, lastCaret.current);
			if (latest.current !== before || !now || now.start !== at.start || !result.ok || result.revision !== item.revision) return setPickError(snippetGone(item.name));
			const edit = pickText(before, at, result.text);
			if (draftBytes(edit.draft) > MAX_MESSAGE_BYTES) return setPickError(SNIPPET_TOO_LONG);
			apply(edit, "other", at.end);
			// A / or @ at the snippet's end is text: no list opens on it.
			const after = triggerIn(edit.draft, edit.caret);
			if (after) setDismissed(after.start);
			setSaid(inserted(item.name));
		}, () => setPickError(snippetGone(item.name))).finally(settle);
	};
	// A command: run once by the server, natively; only an accepted run takes the token, and only while
	// the draft is as it was. A refusal shows the server's words; a Cancel shows nothing; the draft stays.
	const runCommand = async (command: CommandInfo, values: Record<string, string>, at: NonNullable<typeof open>, before: Draft): Promise<string | undefined> => {
		if (!commands) return undefined;
		takeOff();
		try {
			const result = await commands.run(command.id, values);
			if (!result.ok) return result.canceled ? undefined : result.error;
			if (latest.current === before) apply(consumeToken(before, at), "other", at.end);
			// L7: how it went is said by the transcript, when it ends. The ask to confirm it is over.
			setSaid("");
			return undefined;
		} catch {
			return "Lokkit couldn't reach the agent. Nothing ran.";
		} finally {
			settle();
		}
	};
	const [prompt, setPrompt] = useState<{ command: CommandInfo; at: NonNullable<typeof open>; before: Draft } | null>(null);
	const pickCommand = (command: CommandInfo, at: NonNullable<typeof open>) => {
		const before = latest.current;
		if (command.args.length) {
			if (commands?.prompts === false) return;
			return setPrompt({ command, at, before });
		}
		if (command.confirm) setSaid(needsConfirming(command.name));
		void runCommand(command, {}, at, before).then((refusal) => refusal && setPickError(refusal));
	};
	// Focus goes back to the field, the caret where it was, once the prompt has left the page.
	const prompted = useRef(false);
	useEffect(() => {
		if (prompt) {
			prompted.current = true;
			return;
		}
		if (!prompted.current) return;
		prompted.current = false;
		const element = field.current;
		if (!element) return;
		element.focus();
		placeCaret(element, Math.min(lastCaret.current, draftLength(latest.current)));
	}, [prompt]);
	const pick = (hit: MentionHit) => {
		const at = open;
		if (!at || flying.current) return;
		if (hit.type === "snippet") return pickSnippet(hit.snippet, at);
		if (hit.type === "command") return pickCommand(hit.command, at);
		if (hit.type === "path") return apply(pickPath(latest.current, at, hit.path), "other", at.end);
		if (hit.type === "skill") {
			setRepicked((now) => new Set(now).add(hit.skill.id));
			return apply(pickPill(latest.current, at, { type: "skill", skill: hit.skill }), "other", at.end);
		}
		// An action: only its token goes, then its own UI opens, with its own confirmations. Nothing goes to the agent.
		if (hit.type === "action") {
			apply(consumeToken(latest.current, at), "other", at.end);
			return actions?.find((action) => action.id === hit.action)?.run();
		}
		// An object: its snapshot as of now, put where its token still is; a token gone meanwhile takes nothing.
		void objects?.snapshot(hit.kind, hit.objectId).then((result) => {
			if (!result.ok) return setPickError(result.error);
			const now = triggerIn(latest.current, lastCaret.current);
			if (!now || now.trigger !== "@" || now.start !== at.start) return;
			apply(pickPill(latest.current, now, { type: "object", snapshot: result.snapshot }), "other", now.end);
		}, () => {});
	};

	// M11b: only what the server took is cleared, and only while the draft still starts with it.
	const send = () => {
		if (!canSend || pending || flying.current) return;
		const sent = latest.current;
		// Read now: the event that says the caret moved can come after the Enter that sends.
		sentAt.current = (field.current && readSelection(field.current)?.end) ?? lastCaret.current;
		const result = onSend(sent, attached.map((a) => a.path));
		if (held !== undefined) return;
		const clear = () => {
			const before = draftLength(latest.current);
			const rest = withoutSent(latest.current, sent);
			commit(rest, Math.max(0, lastCaret.current - (before - draftLength(rest))));
		};
		if (!(result instanceof Promise)) return clear();
		setPending(true);
		result.then((ok) => ok && clear(), () => {}).finally(() => setPending(false));
	};
	// L12: a send that turned the field or Send off (a start, the skill question) dropped their focus: once they're back, so
	// is the caret, where it was. Focus the user moved meanwhile stays.
	const sentAt = useRef<number | null>(null);
	useEffect(() => {
		const at = sentAt.current;
		const element = field.current;
		if (closed || pending || at === null || !element) return;
		sentAt.current = null;
		const focused = element.ownerDocument.activeElement;
		if (focused && focused !== element.ownerDocument.body) return;
		element.focus();
		placeCaret(element, Math.min(at, draftLength(latest.current)));
	}, [closed, pending]);
	// Focus goes to the next pill's Remove, or to the field when there is none.
	const remove = (index: number) => {
		const next = root.current?.querySelectorAll<HTMLButtonElement>(".attachment-remove")[index + 1];
		attachments?.onAttached(attached.filter((_, i) => i !== index));
		(next ?? field.current)?.focus();
	};
	const [preview, setPreview] = useState<ObjectSnapshot | null>(null);
	const opener = useRef<HTMLButtonElement | null>(null);
	// Focus returns to the pill's button once the modal has left the page: before, the top layer would take it back.
	useEffect(() => {
		if (preview || !opener.current) return;
		opener.current.focus();
		opener.current = null;
	}, [preview]);
	// L1: once the resumed session takes messages, focus goes from Resume (gone with it) to the field; focus the user moved meanwhile stays.
	const resumed = useRef(false);
	useEffect(() => {
		if (closed || !resumed.current) return;
		resumed.current = false;
		const at = document.activeElement;
		const element = field.current;
		if (!element || (at && at !== document.body)) return;
		element.focus();
		placeCaret(element, Math.min(lastCaret.current, draftLength(latest.current)));
	}, [closed]);
	const resume = ended?.resume;
	const showPills = attachments !== undefined && (attached.length > 0 || saving > 0 || attachments.dragging === true);
	const attach = attachments && <IconButton icon="paperclip" name="Attach files" disabled={closed} onClick={attachments.onAttach} />;
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		// A pill's own button keeps its keys.
		if (event.target !== event.currentTarget) return;
		// L46: a read-only field takes none, Undo included.
		if (closed) return;
		const composingKey = event.nativeEvent.isComposing || event.keyCode === 229;
		if (!composingKey && (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "z") {
			event.preventDefault();
			return step(event.shiftKey ? "redo" : "undo");
		}
		const action = composerKey({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode }, working, listOpen);
		if (action === null) return;
		// With nothing to pick, Tab moves focus as usual and Enter sends what was typed, "/tmp" included.
		if (action === "pick" && hits.length === 0 && event.key === "Tab") return;
		event.preventDefault();
		// M11c: a pick in flight: Enter on its token does nothing until it settles.
		if (flying.current && (action === "send" || action === "pick")) return;
		// Nothing to pick yet, but a / group is still loading: what's typed may name it, so Enter doesn't send it.
		if (action === "pick" && slashList && hits.length === 0 && list?.groups.some((group) => group.status === "loading")) return;
		if (action === "send" || (action === "pick" && hits.length === 0)) send();
		else if (action === "stop") onStop();
		else if (action === "close") setDismissed(open?.start ?? null);
		else if (action === "pick") {
			// No active option (a shared name): Enter neither picks nor sends.
			if (current) pick(current);
		} else {
			const next = stepHit(hits, activeIndex, action);
			if (next) setActive(next.id);
		}
	};
	const copy = (event: ClipboardEvent<HTMLDivElement>, cut: boolean) => {
		const element = field.current;
		const range = element && readSelection(element);
		if (!range || range.start === range.end) return;
		event.preventDefault();
		event.clipboardData.setData("text/plain", draftClipboard(sliceDraft(latest.current, range.start, range.end)));
		if (cut && !closed) apply(replaceRange(latest.current, range.start, range.end, EMPTY_DRAFT), "other", range.end);
	};
	const buttons = (
		<div className="chat-composer-buttons">
			{working && <IconButton icon="square" name={stopName} round className="chat-stop" onClick={onStop} />}
			<IconButton icon="arrow-up" name={busy ? "Starting…" : pending ? "Sending…" : "Send"} tone="primary" round
				disabled={!canSend || pending} aria-busy={busy || pending || undefined} title={!canSend && problem ? problem : undefined} onClick={send} />
		</div>
	);
	const shownPlaceholder = placeholder ?? `Message ${agent}…`;
	return (
		<div ref={root} className={attachments?.dragging ? "chat-composer chat-composer-dragging" : "chat-composer"}>
			{list && open && <MentionList id={listId} trigger={open.trigger} groups={list.groups} more={list.more} active={current?.id ?? ""} onActive={setActive} onPick={pick} {...(shared ? { shared } : {})} {...(few !== undefined ? { few } : {})} />}
			{(atOn || slashOn) && (
				<p className="visually-hidden" role="status">
					{list && open
						? [atMatches(hits.length), ...list.groups.filter((group) => group.status === "error").map((group) => group.note), shared].filter(Boolean).join(" ")
						: said}
				</p>
			)}
			{showPills && <AttachmentPills items={attached} {...(attachments.thumbs ? { thumbs: attachments.thumbs } : {})} {...(closed ? {} : { onRemove: remove })} saving={saving} dragging={attachments.dragging ?? false} />}
			<div className="chat-composer-row">
				<div
					key={epoch}
					ref={field}
					className="chat-composer-input"
					role="textbox"
					aria-multiline="true"
					aria-label={`Message to ${agent}`}
					aria-placeholder={shownPlaceholder}
					contentEditable={!closed}
					suppressContentEditableWarning
					// L46: ended, it is read-only and still focusable, so a session that ends mid-word leaves the focus where it was.
					tabIndex={status === "ended" ? 0 : undefined}
					aria-readonly={status === "ended" || undefined}
					aria-disabled={(closed && status !== "ended") || undefined}
					data-empty={draft.length === 0 && !composing ? "" : undefined}
					aria-invalid={problem ? true : undefined}
					aria-describedby={problem ? errorId : undefined}
					{...(atOn || slashOn ? {
						"aria-autocomplete": "list" as const,
						"aria-expanded": listOpen,
						"aria-controls": hits.length ? listId : undefined,
						"aria-activedescendant": activeIndex >= 0 ? optionId(listId, activeIndex) : undefined,
					} : {})}
					onFocus={(event) => {
						// L15: a dialog that closes gives focus back without the caret, and typing needs one.
						const element = event.currentTarget;
						if (event.target === element && !readSelection(element)) placeCaret(element, Math.min(lastCaret.current, draftLength(latest.current)));
					}}
					onBlur={() => setSel(null)}
					onKeyDown={onKeyDown}
					onCopy={(event) => copy(event, false)}
					onCut={(event) => copy(event, true)}
					onCompositionStart={() => {
						composingNow.current = true;
						setComposing(true);
						const element = field.current;
						composeAt.current = (element && readSelection(element)) ?? { start: lastCaret.current, end: lastCaret.current };
					}}
					onCompositionEnd={(event) => {
						composingNow.current = false;
						setComposing(false);
						const at = composeAt.current ?? { start: lastCaret.current, end: lastCaret.current };
						composeAt.current = null;
						refocus.current = true;
						if (event.data) apply(insertText(latest.current, at.start, at.end, event.data), "type", at.end);
						else commit(latest.current, at.start);
						setEpoch((n) => n + 1);
					}}
					onPaste={(event) => {
						// M11a: a pasted file or image becomes a pill; pasted text stays text, and HTML is never read.
						event.preventDefault();
						if (closed) return;
						const items = attachments ? droppedItems(event.clipboardData) : [];
						if (items.length) return attachments!.onFiles(items);
						const text = event.clipboardData.getData("text/plain");
						const element = field.current;
						const range = element && readSelection(element);
						if (text && range) apply(insertText(latest.current, range.start, range.end, text), "other", range.end);
					}}
				>
					{draft.map((part, i) => (part.type === "text" ? part.text : (
						<InlinePill key={`pill-${i}`} part={part} unavailable={part.type === "skill" && off.has(part.skill.id)}
							onPreview={(button) => {
								if (part.type !== "object") return;
								opener.current = button;
								setPreview(part.snapshot);
							}} />
					)))}
					<br data-tail="" />
				</div>
				{!picker && attach}
				{!picker && buttons}
			</div>
			{picker && (
				<div className="chat-composer-foot">
					<div className="chat-composer-picker">{attach}{picker}</div>
					{buttons}
				</div>
			)}
			{status === "ended" && (
				<div className="chat-composer-line chat-composer-ended">
					<p className="chat-muted">{ended?.line ?? "This conversation has ended."}</p>
					{resume && (
						<button type="button" className="button button-small" aria-disabled={resume.busy || undefined} aria-busy={resume.busy || undefined}
							onClick={() => {
								if (resume.busy) return;
								resumed.current = true;
								resume.onResume();
							}}>
							{resume.busy ? "Resuming…" : "Resume"}
						</button>
					)}
				</div>
			)}
			{status === "ended" && resume?.error && <p className="chat-composer-line error" role="alert">{resume.error}</p>}
			{problem && (
				<p id={errorId} className="chat-composer-line error" role="alert">
					{problem}
				</p>
			)}
			{preview && <SnapshotPreview snapshot={preview} onClose={() => setPreview(null)} />}
			{prompt && (
				<CommandPrompt command={{ ...prompt.command, agent: commands?.agent ?? agent }} onCancel={() => setPrompt(null)}
					onRun={async (values) => {
						const refusal = await runCommand(prompt.command, values, prompt.at, prompt.before);
						if (refusal === undefined) setPrompt(null);
						return refusal;
					}} />
			)}
		</div>
	);
}

/**
 * M11c: a command's arguments, before it runs (Chat.md "CommandPrompt"): the native <dialog>, its
 * fields' labels and help in Lokkit's words from the inventory. Escape or Cancel runs nothing; a
 * refusal shows under the fields with the values kept.
 */
export function CommandPrompt({ command, onRun, onCancel }: {
	command: { name: string; description: string; args: CommandInfo["args"]; agent: string };
	onRun(values: Record<string, string>): Promise<string | undefined>;
	onCancel(): void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const first = useRef<HTMLInputElement>(null);
	const heading = useId();
	const described = useId();
	const ids = useId();
	const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(command.args.map((arg) => [arg.key, ""])));
	const [running, setRunning] = useState(false);
	const [refusal, setRefusal] = useState<string>();
	useEffect(() => {
		const element = dialog.current;
		if (element && !element.open) element.showModal?.();
		first.current?.focus();
	}, []);
	const ready = command.args.every((arg) => !arg.required || (values[arg.key] ?? "").trim() !== "");
	const submit = async (event: { preventDefault(): void }) => {
		event.preventDefault();
		if (!ready || running) return;
		setRunning(true);
		setRefusal(undefined);
		try {
			const answer = await onRun(values);
			if (answer !== undefined) setRefusal(answer);
		} finally {
			setRunning(false);
		}
	};
	return (
		<dialog ref={dialog} className="dialog command-prompt" aria-labelledby={heading} aria-describedby={described} aria-busy={running || undefined} onCancel={(event) => {
			event.preventDefault();
			if (!running) onCancel();
		}} onClose={() => {
			// Chromium closes a dialog itself at a repeated Escape, whatever onCancel says. While running, it comes back.
			if (dialog.current && !dialog.current.open) dialog.current.showModal();
		}}>
			<form className="dialog-form" onSubmit={(event) => void submit(event)}>
				<h2 id={heading} className="dialog-title">{`Run /${command.name}`}</h2>
				<p id={described} className="muted dialog-help">{command.description}</p>
				{command.args.map((arg, i) => (
					<label key={arg.key} className="dialog-field">
						<span>{arg.label}</span>
						<input ref={i === 0 ? first : undefined} type="text" name={arg.key} autoComplete="off" className="dialog-input" value={values[arg.key] ?? ""} maxLength={arg.max} disabled={running}
							spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-required={arg.required || undefined}
							{...(arg.help ? { "aria-describedby": `${ids}-${i}` } : {})}
							onChange={(event) => setValues((now) => ({ ...now, [arg.key]: event.target.value }))} />
						{arg.help && <span id={`${ids}-${i}`} className="muted dialog-help">{arg.help}</span>}
					</label>
				))}
				{refusal && <p className="error" role="alert">{refusal}</p>}
				<div className="dialog-actions">
					<button type="button" className="button button-small" disabled={running} onClick={onCancel}>Cancel</button>
					<button type="submit" className="button button-small button-primary" disabled={!ready || running} aria-busy={running || undefined}>{running ? "Running…" : "Run"}</button>
				</div>
			</form>
		</dialog>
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

/**
 * L41: the pick a saved answer came from (questionAnswers, read back), so a card drawn again marks what was chosen; what
 * is no option's label was typed in Other. ponytail: the longest label wins, so where labels overlap ("A", "B" and
 * "A, B"), or Other's text starts with a label and a comma, a mark can be wrong; saving the labels apart would settle it. The "Answered:" line is always right.
 */
export function answeredPick(question: ChatQuestion, answer: string | undefined): Pick {
	if (!answer) return NO_PICK;
	const labels = question.options.map((o) => o.label).sort((a, b) => b.length - a.length);
	if (!question.multiSelect) return labels.includes(answer) ? { chosen: [answer], other: null } : { chosen: [], other: answer };
	const chosen: string[] = [];
	let rest = answer;
	for (;;) {
		const label = labels.find((l) => !chosen.includes(l) && (rest === l || rest.startsWith(`${l}, `)));
		if (label === undefined) return { chosen, other: rest };
		chosen.push(label);
		if (rest === label) return { chosen, other: null };
		rest = rest.slice(label.length + 2);
	}
}

export interface QuestionCardProps {
	id: string;
	questions: readonly ChatQuestion[];
	answers?: Readonly<Record<string, string>>;
	/** The user stopped the turn before answering: greyed, with no Submit (row 77). */
	withdrawn?: boolean;
	/** L19: how it ended with no pick here: by a message, withdrawn by the agent or its session's end, or not on record. */
	ended?: "chat" | "withdrawn" | "unknown";
	onAnswer(id: string, answers: Record<string, string>): void;
	/** Why the answer was refused; shown under the card. */
	error?: string;
	/** A worker's row: its Reply, beside Submit and in place of Other. */
	reply?: ReactNode;
	/** The user answers in their own words instead: no Submit and no `reply` while that box is open under the card. */
	replying?: boolean;
}

/** L19: a question's last line when its card's options didn't answer it, in Lokkit's words. */
const QUESTION_ENDS = { chat: "Answered in chat", withdrawn: "Not answered", unknown: "How this ended isn't on record." } as const;
const NO_PICK: Pick = { chosen: [], other: null };

export function QuestionCard({ id, questions, answers, withdrawn = false, ended, onAnswer, error, reply, replying = false }: QuestionCardProps) {
	const name = useId();
	const [picks, setPicks] = useState<Pick[]>(() => questions.map(() => ({ chosen: [], other: null })));
	const [sending, setSending] = useState(false);
	// Only a refusal ends the sending: an earlier one that goes as the answer is sent again doesn't.
	useEffect(() => {
		if (error !== undefined) setSending(false);
	}, [error]);
	const answered = answers !== undefined;
	const closed = answered || withdrawn || ended !== undefined;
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
				// Ended some other way: what was half picked isn't what happened.
				// L41: answered here, the picks are exact; anywhere else they are read back from the saved answer.
				const mine = ready !== null && ready[q.question] === answers?.[q.question];
				const pick = answered && !mine ? answeredPick(q, answers[q.question]) : ended && !answered ? NO_PICK : picks[i]!;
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
						{reply === undefined && (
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
						)}
						{answered && <p className="chat-question-answer">Answered: {answers[q.question] ?? "no answer"}</p>}
					</fieldset>
				);
			})}
			{!answered && (withdrawn || ended) && <p className="chat-question-answer">{withdrawn ? "Not answered: stopped" : QUESTION_ENDS[ended!]}</p>}
			{!closed && !replying && (
				<div className="chat-question-actions">
					{/* aria-disabled while it sends, so it keeps focus; a second press does nothing. */}
					<button type="button" className="button button-small" disabled={!ready} aria-disabled={sending || undefined} onClick={submit}>
						{sending ? "Sending…" : "Submit"}
					</button>
					{reply}
				</div>
			)}
			{error && (
				<p className="chat-question-error error" role="alert">
					{error}
				</p>
			)}
		</div>
	);
}

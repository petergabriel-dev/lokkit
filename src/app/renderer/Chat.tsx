// The chat view in the Worklog style (docs/design/components/Chat.md): the Transcript of a live
// session. Agent text is Markdown rendered to React elements with links and images as plain text and
// no raw HTML (invariant 10); the user's text is plain.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode, type Ref } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AgentStatus, Attachment, ChatQuestion, ChatRow, Cli, FileHit, FileSearchResult, Mode } from "../main/policy.ts";
import type { ModelLists, ProposalAction } from "../main/proposals.ts";
import { baseName, droppedItems, filesMatch, insertMention, mentionAt, MORE_FILES, NO_FILES, type DraftAttachment, type DroppedItem } from "./attach.ts";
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
	/** M11a: an attached image's thumbnail and preview, from the Electron process; without it no image is drawn. */
	thumbs?: Thumbs;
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

export function Transcript({ rows, hidden = 0, mode, status, onAnswer, questionErrors = {}, cards, work, offers, thumbs }: TranscriptProps) {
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
					<Row key={`${entry.row.kind}:${entry.row.id}`} row={entry.row} onAnswer={onAnswer} error={entry.row.kind === "question" ? questionErrors[entry.row.id] : undefined} status={status} cards={cards} offers={offers} thumbs={thumbs} />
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

function Row({ row, onAnswer, error, status, cards, offers, thumbs }: { row: ChatRow; onAnswer: TranscriptProps["onAnswer"]; error?: string; status: AgentStatus; cards?: ProposalProps; offers?: OfferProps; thumbs?: Thumbs }) {
	switch (row.kind) {
		case "user":
			return row.attachments?.length
				? <SentMessage text={row.text} attachments={row.attachments} {...(thumbs ? { thumbs } : {})} />
				: <div className="chat-row chat-user">{row.text}</div>;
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
export function composerState(status: AgentStatus, text: string, error?: string, attached = 0, saving = false): { closed: boolean; working: boolean; canSend: boolean; problem?: string } {
	const closed = status === "starting" || status === "ended" || status === "error";
	const working = status === "working" || status === "waiting";
	const tooLong = encoder.encode(text).length > MAX_MESSAGE_BYTES;
	const problem = tooLong ? "This message is too long." : error;
	return { closed, working, canSend: !closed && (text.trim() !== "" || attached > 0) && !tooLong && !saving, ...(problem ? { problem } : {}) };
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
export function SentMessage({ text, attachments, thumbs, open: initial }: { text: string; attachments: readonly Attachment[]; thumbs?: Thumbs; open?: string }) {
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
		</div>
	);
}

function SentPill({ item, thumbs, open, onToggle }: { item: Attachment; thumbs?: Thumbs; open: boolean; onToggle(): void }) {
	const button = item.kind === "image" && !item.missing && thumbs !== undefined;
	const src = useThumb(button ? thumbs : undefined, item.path, "pill");
	const missing = item.missing === true || (button && src === null);
	const words = (
		<span className="attachment-words">
			<span className="attachment-kind">{item.kind}</span>{" · "}<span className="attachment-name">{baseName(item.path)}</span>
			{missing && <>{" · "}<span>missing</span></>}
		</span>
	);
	if (missing) return <li className="attachment-pill attachment-missing" title={item.path}>{words}</li>;
	if (!button) return <li className="attachment-pill" title={item.path}>{words}</li>;
	return (
		<li className="attachment-item">
			<button type="button" className="attachment-pill attachment-open" title={item.path} aria-expanded={open} onClick={onToggle}>
				{src && <ThumbImage src={src} size="pill" alt="" />}
				{words}
			</button>
		</li>
	);
}

/**
 * M11a: the Composer's pills (Chat.md "Composer: pills, Attach…, paste and drop"): inset, each its
 * kind and name in words, its full path in `title`, an image's thumbnail first; Remove by name.
 */
export function AttachmentPills({ items, thumbs, onRemove, saving = 0, dragging = false }: {
	items: readonly DraftAttachment[]; thumbs?: Thumbs; onRemove?(index: number): void; saving?: number; dragging?: boolean;
}) {
	return (
		<ul className="attachment-pills" aria-label="Attachments">
			{items.map((item, i) => (
				<li key={item.path} className="attachment-pill" title={item.path}>
					{item.kind === "image" && thumbs && <Thumb path={item.path} size="pill" alt="" thumbs={thumbs} />}
					<span className="attachment-words">
						<span className="attachment-kind">{item.kind}</span>{" · "}<span className="attachment-name">{item.name}</span>
					</span>
					{onRemove && (
						<button type="button" className="attachment-remove" aria-label={`Remove ${item.name}`} onClick={() => onRemove(i)}>
							Remove
						</button>
					)}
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
export function dropZone(onFiles: (items: DroppedItem[]) => void, onDragging: (over: boolean) => void) {
	const files = (event: DragEvent<HTMLElement>) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
	return {
		onDragEnter: (event: DragEvent<HTMLElement>) => {
			if (!files(event)) return;
			event.preventDefault();
			onDragging(true);
		},
		onDragOver: (event: DragEvent<HTMLElement>) => {
			if (!files(event)) return;
			event.preventDefault();
			event.dataTransfer.dropEffect = "copy";
		},
		onDragLeave: (event: DragEvent<HTMLElement>) => {
			if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onDragging(false);
		},
		onDrop: (event: DragEvent<HTMLElement>) => {
			if (!files(event)) return;
			event.preventDefault();
			onDragging(false);
			onFiles(droppedItems(event.dataTransfer));
		},
	};
}

/** M11a: what a Composer that takes attachments is given by its owner, who holds the list. */
export interface ComposerAttachments {
	attached: readonly DraftAttachment[];
	onAttached(next: DraftAttachment[]): void;
	/** Attach…: the native dialog, through the owner. */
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

/**
 * M11a: the @ list (Chat.md "MentionList: the @ list"): a float pane above the Composer. Focus stays
 * in the field, which names the active option; each option reads "<path>, <kind>".
 */
export function MentionList({ id, found, active, onActive, onPick }: { id: string; found: FileSearchResult; active: number; onActive(index: number): void; onPick(hit: FileHit): void }) {
	return (
		<div className="mention-list">
			{found.ok && found.hits.length > 0 && (
				<ul id={id} className="mention-options" role="listbox" aria-label="Files">
					{found.hits.map((hit, i) => (
						<li key={hit.path} id={`${id}-${i}`} className="mention-option" role="option" aria-selected={i === active} aria-label={`${hit.path}, ${hit.kind}`}
							onMouseDown={(event) => event.preventDefault()} onMouseMove={() => i !== active && onActive(i)} onClick={() => onPick(hit)}>
							<span className="mention-path"><bdi>{hit.path}</bdi></span>
							<span className="mention-kind">{hit.kind}</span>
						</li>
					))}
				</ul>
			)}
			{found.ok && found.hits.length === 0 && <p className="mention-line">{NO_FILES}</p>}
			{found.ok && found.more && <p className="mention-line">{MORE_FILES}</p>}
			{!found.ok && <p className="mention-line">{found.error}</p>}
		</div>
	);
}

export interface ComposerProps {
	/** The agent's name, as in "Message Claude Code…". */
	agent: string;
	status: AgentStatus;
	error?: string;
	/** M11a: with the paths attached; none without attachments. */
	onSend(text: string, paths: string[]): void;
	onStop(): void;
	/** M11a: the message's attachments, held by the owner. Without them the Composer is text only. */
	attachments?: ComposerAttachments;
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
	/** M11a: the @ list's search. Without it, @ is plain text. */
	mentions?: ComposerMentions;
}

export function Composer({ agent, status, error, onSend, onStop, textareaRef, placeholder, picker, value, onChange, busy = false, attachments, mentions }: ComposerProps) {
	const [own, setOwn] = useState("");
	const root = useRef<HTMLDivElement>(null);
	const text = value ?? own;
	const setText = (next: string) => (onChange ? onChange(next) : setOwn(next));
	const errorId = useId();
	const attached = attachments?.attached ?? [];
	const saving = attachments?.saving ?? 0;
	const { closed, working, canSend, problem } = composerState(status, text, error ?? attachments?.error, attached.length, saving > 0);

	// M11a: the @ list. The token is the one the caret ends; Escape closes it until the caret leaves it.
	const listId = useId();
	const [caret, setCaret] = useState<number | null>(null);
	const [dismissed, setDismissed] = useState<number | null>(null);
	const [found, setFound] = useState<FileSearchResult>();
	const [active, setActive] = useState(0);
	const asked = useRef(0);
	const search = useRef(mentions?.search);
	search.current = mentions?.search;
	const placeCaret = useRef<number | null>(null);
	const token = mentions && !closed && caret !== null ? mentionAt(text, caret) : null;
	const mention = token && token.start !== dismissed ? token : null;
	const query = mention ? `${mention.start}:${mention.query}` : undefined;
	useEffect(() => {
		if (!token) setDismissed(null);
	}, [token === null]);
	// Only the newest search's answer is shown; while one is pending, the last results stay.
	useEffect(() => {
		const ask = ++asked.current;
		if (!mention || !search.current) return setFound(undefined);
		search.current(mention.query).then((result) => {
			if (ask !== asked.current) return;
			setFound(result);
			setActive(0);
		}, () => {});
	}, [query]);
	useLayoutEffect(() => {
		const at = placeCaret.current;
		if (at === null) return;
		placeCaret.current = null;
		root.current?.querySelector("textarea")?.setSelectionRange(at, at);
	}, [text]);
	const listOpen = mention !== null && found !== undefined;
	const hits = listOpen && found.ok ? found.hits : [];
	useEffect(() => {
		if (hits.length) document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: "nearest" });
	}, [active, hits.length]);
	const pick = (hit: FileHit) => {
		if (!mention) return;
		const next = insertMention(text, mention.start, hit);
		placeCaret.current = next.caret;
		setText(next.text);
		setCaret(next.caret);
	};
	const send = () => {
		if (!canSend) return;
		onSend(attached.length > 0 && text.trim() === "" ? "" : text, attached.map((a) => a.path));
		if (value === undefined) setOwn("");
	};
	// Focus goes to the next pill's Remove, or to the field when there is none.
	const remove = (index: number) => {
		const next = root.current?.querySelectorAll<HTMLButtonElement>(".attachment-remove")[index + 1];
		attachments?.onAttached(attached.filter((_, i) => i !== index));
		(next ?? root.current?.querySelector("textarea"))?.focus();
	};
	const showPills = attachments !== undefined && (attached.length > 0 || saving > 0 || attachments.dragging === true);
	const attach = attachments && (
		<button type="button" className="button button-small button-quiet" disabled={closed} onClick={attachments.onAttach}>
			Attach…
		</button>
	);
	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		const action = composerKey({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode }, working, listOpen);
		if (action === null) return;
		// Tab with nothing to pick moves focus as usual.
		if (action === "pick" && event.key === "Tab" && hits.length === 0) return;
		event.preventDefault();
		if (action === "send") send();
		else if (action === "stop") onStop();
		else if (action === "close") setDismissed(mention?.start ?? null);
		else if (action === "pick") {
			const hit = hits[active];
			if (hit) pick(hit);
		} else if (hits.length) setActive((now) => (now + (action === "down" ? 1 : hits.length - 1)) % hits.length);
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
		<div ref={root} className={attachments?.dragging ? "chat-composer chat-composer-dragging" : "chat-composer"}>
			{listOpen && <MentionList id={listId} found={found} active={active} onActive={setActive} onPick={pick} />}
			{mentions && (
				<p className="visually-hidden" role="status">
					{listOpen ? (found.ok ? filesMatch(found.hits.length) : found.error) : ""}
				</p>
			)}
			{showPills && <AttachmentPills items={attached} {...(attachments.thumbs ? { thumbs: attachments.thumbs } : {})} {...(closed ? {} : { onRemove: remove })} saving={saving} dragging={attachments.dragging ?? false} />}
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
					{...(mentions ? {
						"aria-autocomplete": "list" as const,
						"aria-expanded": listOpen,
						"aria-controls": hits.length ? listId : undefined,
						"aria-activedescendant": hits.length ? `${listId}-${active}` : undefined,
					} : {})}
					onChange={(event) => {
						setText(event.target.value);
						setCaret(event.target.selectionStart);
					}}
					onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
					onBlur={() => setCaret(null)}
					onKeyDown={onKeyDown}
					onPaste={(event) => {
						// M11a: a pasted file or image becomes a pill; pasted text stays text.
						if (!attachments) return;
						const items = droppedItems(event.clipboardData);
						if (!items.length) return;
						event.preventDefault();
						attachments.onFiles(items);
					}}
				/>
				{!picker && attach}
				{!picker && buttons}
			</div>
			{picker && (
				<div className="chat-composer-foot">
					<div className="chat-composer-picker">{attach}{picker}</div>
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

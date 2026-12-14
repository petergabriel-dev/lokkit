// The chat view in the Worklog style (docs/design/components/Chat.md): the Transcript of a live
// session. Agent text is Markdown rendered to React elements with links and images as plain text and
// no raw HTML (invariant 10); the user's text is plain.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AgentStatus, ChatRow, Mode } from "../main/policy.ts";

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

export interface TranscriptProps {
	rows: readonly ChatRow[];
	/** How many older rows the reducer dropped (chat.ts MAX_ROWS). */
	hidden?: number;
	mode: Mode;
	status: AgentStatus;
	onAnswer(id: string, answers: Record<string, string>): void;
}

export function Transcript({ rows, hidden = 0, mode, status, onAnswer }: TranscriptProps) {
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
		const text = ANNOUNCE[status];
		if (text) setAnnouncement(text);
	}, [status]);

	// Follow new rows only while the view is already at the bottom.
	useLayoutEffect(() => {
		const el = scroller.current;
		if (el && atBottom.current) el.scrollTop = el.scrollHeight;
	}, [rows, status]);
	const onScroll = () => {
		const el = scroller.current;
		if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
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
				{rows.map((row) => (
					<Row key={`${row.kind}:${row.id}`} row={row} onAnswer={onAnswer} />
				))}
				{status === "working" && <p className="chat-row chat-muted">working…</p>}
			</div>
			<div className="visually-hidden" role="status">
				{announcement}
			</div>
		</>
	);
}

function Row({ row }: { row: ChatRow; onAnswer: TranscriptProps["onAnswer"] }) {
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
				<div className="chat-row chat-question">
					{row.questions.map((q) => (
						<p key={q.question} className="chat-prose">
							{q.question}
						</p>
					))}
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
}

export function Composer({ agent, status, error, onSend, onStop, textareaRef }: ComposerProps) {
	const [text, setText] = useState("");
	const errorId = useId();
	const { closed, working, canSend, problem } = composerState(status, text, error);
	const send = () => {
		if (!canSend) return;
		onSend(text);
		setText("");
	};
	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		const action = composerKey({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode }, working);
		if (action === null) return;
		event.preventDefault();
		if (action === "send") send();
		else onStop();
	};
	return (
		<div className="chat-composer">
			<div className="chat-composer-row">
				<textarea
					ref={textareaRef}
					className="chat-composer-input"
					aria-label={`Message to ${agent}`}
					placeholder={`Message ${agent}…`}
					rows={1}
					value={text}
					disabled={closed}
					aria-invalid={problem ? true : undefined}
					aria-describedby={problem ? errorId : undefined}
					onChange={(event) => setText(event.target.value)}
					onKeyDown={onKeyDown}
				/>
				<div className="chat-composer-buttons">
					{working && (
						<button type="button" className="button button-small" onClick={onStop}>
							Stop
						</button>
					)}
					<button type="button" className="button button-small" disabled={!canSend} onClick={send}>
						Send
					</button>
				</div>
			</div>
			{status === "ended" && <p className="chat-composer-line chat-muted">This thread has ended. Resume it to continue.</p>}
			{problem && (
				<p id={errorId} className="chat-composer-line error" role="alert">
					{problem}
				</p>
			)}
		</div>
	);
}

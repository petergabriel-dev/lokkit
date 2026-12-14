// The chat view in the Worklog style (docs/design/components/Chat.md): the Transcript of a live
// session. Agent text is Markdown rendered to React elements with links and images as plain text and
// no raw HTML (invariant 10); the user's text is plain.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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

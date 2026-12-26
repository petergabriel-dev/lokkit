import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Cli, Mode } from "../main/policy.ts";
import { IconButton } from "./Icon.tsx";
import { CHECKOUT_LABELS, CLI_LABELS, conversationName } from "./labels.ts";
import type { SessionStatus } from "./SessionPanel.tsx";

export interface ThreadRow {
	/** The row's stable key; its button is `thread-<id>`. */
	id: string;
	cli: Cli;
	mode: Mode;
	title?: string;
	lastActiveAt: string;
	/** Set for a thread with a session in this window; a past thread has none. */
	live?: SessionStatus;
	planCount: number;
	noteCount: number;
	resumable: boolean;
	/** M10a: a conversation that holds or waits for the project's checkout. */
	checkout?: "holds" | "waits";
	/** M10a: the conversation's model id, on its second line. */
	model?: string;
	/** M10b: how many of the conversation's rows need the user; a count chip when above 0. */
	needs?: number;
}

interface Props {
	threads: ThreadRow[];
	activeId?: string;
	/** Why the project's saved threads can't be shown, from the store. */
	error?: string;
	onSelect(id: string): void;
	onClose(id: string): void;
	onRename(id: string, title: string): void;
	/** M10a: New conversation: the bare composer, its field focused. */
	onNew(): void;
}

const SUFFIX: Record<SessionStatus, string> = { starting: "starting…", idle: "", working: "", waiting: "", switching: "", exited: "ended", error: "failed" };

/** M10b: the count chip's words: "1 needs you", "<n> need you"; none at 0. */
export const needsWords = (n: number | undefined): string => (n ? `${n} ${n === 1 ? "needs" : "need"} you` : "");

/**
 * M10a: a conversation's second line: its checkout words, else "starting…" or "failed", else "Ended" when it isn't
 * running, else its agent and model.
 */
export function conversationLine(thread: ThreadRow): string {
	if (thread.checkout) return CHECKOUT_LABELS[thread.checkout];
	if (thread.live === "starting" || thread.live === "error") return SUFFIX[thread.live];
	if (!thread.live || thread.live === "exited") return "Ended";
	return thread.model ? `${CLI_LABELS[thread.cli]} · ${thread.model}` : CLI_LABELS[thread.cli];
}

/** Focuses the list's current row, or (M10a) New conversation when the list is empty (F6). */
export function focusThreads(): void {
	(document.querySelector<HTMLElement>('.thread[tabindex="0"]') ?? document.querySelector<HTMLElement>(".threads-new"))?.focus();
}

// A list of buttons with a roving tabindex: Up/Down and Home/End move focus, Enter/Space select (the
// native button click), F2 renames. Close buttons are mouse targets; the keyboard path is ⌘W.
export function ThreadList({ threads, activeId, error, onSelect, onClose, onRename, onNew }: Props) {
	const list = useRef<HTMLUListElement>(null);
	const [renaming, setRenaming] = useState<string>();
	const [focusId, setFocusId] = useState<string>();
	// The row that takes Tab: the focused one, else the selected one, else the first.
	const ids = threads.map((t) => t.id);
	const current = [focusId, activeId].find((id) => id !== undefined && ids.includes(id)) ?? ids[0];

	const labels = threads.map((t) => `${t.id}:${t.title ?? ""}:${t.live ?? ""}:${conversationLine(t)}`).join();
	useEffect(() => {
		list.current?.querySelector(`#thread-${CSS.escape(activeId ?? "")}`)?.scrollIntoView({ block: "nearest" });
	}, [activeId, labels]);

	const focusRow = (id: string) => list.current?.querySelector<HTMLElement>(`#thread-${CSS.escape(id)}`)?.focus();

	const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
		if (renaming !== undefined) return;
		const index = ids.indexOf(focusId ?? "");
		if (index === -1 || !(event.target as HTMLElement).classList.contains("thread")) return;
		if (event.key === "F2") {
			event.preventDefault();
			setRenaming(ids[index]);
			return;
		}
		const target = { ArrowDown: Math.min(index + 1, ids.length - 1), ArrowUp: Math.max(index - 1, 0), Home: 0, End: ids.length - 1 }[event.key];
		if (target === undefined) return;
		event.preventDefault();
		focusRow(ids[target]!);
	};

	const finishRename = (id: string, title: string | undefined) => {
		setRenaming(undefined);
		// Back to the row, which the field replaced; after React has put it back.
		requestAnimationFrame(() => focusRow(id));
		if (title !== undefined) onRename(id, title);
	};

	return (
		<nav className="threads" aria-label="Conversations">
			<div className="threads-head">
				<h2 className="threads-title">Conversations</h2>
				<IconButton icon="square-pen" name="New conversation" className="threads-new" onClick={onNew} />
			</div>
			{error && <p className="error threads-error" role="alert">{error}</p>}
			{threads.length === 0 && !error && <p className="muted threads-empty">No conversations yet. Your first message starts one.</p>}
			<ul className="thread-list" ref={list} onKeyDown={onKeyDown} hidden={threads.length === 0}>
				{threads.map((thread) => {
					const selected = thread.id === activeId;
					// M10b: every row is a conversation; its workers are rows in its transcript.
					const label = conversationName(thread);
					const line2 = conversationLine(thread);
					const needs = needsWords(thread.needs);
					return (
						<li key={thread.id} className="thread-item" data-mode={thread.mode} data-selected={selected || undefined} data-past={!thread.live || undefined}>
							{renaming === thread.id ? (
								<RenameField initial={thread.title ?? ""} label={label} onDone={(title) => finishRename(thread.id, title)} />
							) : (
								<button type="button" id={`thread-${thread.id}`} className="thread" aria-current={selected ? "true" : undefined}
									aria-keyshortcuts="F2" tabIndex={thread.id === current ? 0 : -1} title={[label, line2, needs].filter(Boolean).join(", ")}
									onFocus={() => setFocusId(thread.id)} onClick={() => onSelect(thread.id)}>
									{/* M10b: a conversation: its name on line 1 with its needs-you chip at the right; line 2 its agent and
									    model, its checkout words or "Ended". Read as "<title>, <line 2>, <n> need(s) you": the chip comes last. */}
									<span className="thread-line"><span className="thread-label">{label}</span></span>
									<span className="thread-sub"><span className="visually-hidden">, </span><span className={thread.checkout ? "thread-checkout" : "thread-counts"}>{line2}</span></span>
									{needs && <span className="thread-count"><span className="visually-hidden">, </span>{needs}</span>}
								</button>
							)}
							{thread.live && (
								<button type="button" className="thread-close" tabIndex={-1} aria-label={`Close ${label}`} onClick={() => onClose(thread.id)}>
									<span aria-hidden="true">×</span>
								</button>
							)}
						</li>
					);
				})}
			</ul>
		</nav>
	);
}

interface RenameProps {
	initial: string;
	label: string;
	/** The new title, or undefined when cancelled. */
	onDone(title: string | undefined): void;
}

// Enter saves, Escape cancels; leaving the field cancels too, so a stray click never renames.
function RenameField({ initial, label, onDone }: RenameProps) {
	const input = useRef<HTMLInputElement>(null);
	const done = useRef(false);
	const finish = (title: string | undefined) => {
		if (done.current) return;
		done.current = true;
		onDone(title);
	};
	useEffect(() => {
		input.current?.focus();
		input.current?.select();
	}, []);
	return (
		<input ref={input} className="thread-rename" type="text" defaultValue={initial} maxLength={80} aria-label={`Rename ${label}`}
			onBlur={() => finish(undefined)}
			onKeyDown={(event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					const title = event.currentTarget.value.trim();
					finish(title && title !== initial ? title : undefined);
				} else if (event.key === "Escape") {
					event.preventDefault();
					finish(undefined);
				}
			}} />
	);
}

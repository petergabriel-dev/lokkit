// The panels under the Git pane (GitPanels.md, ADR-0054): the uncommitted files with a commit message, and what there is
// to push or to pull. The server checks everything again; the page names the files the user ticked, with a print of what
// it showed. Paths, names and git's words are plain text (rule 10).
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { CheckoutView, CommitResult, GitFile, GitFilesResult, GitState } from "../main/policy.ts";
import { changedBy, committedFiles, countOf, counted, editedBy, pushStopped, settingsLeft } from "./labels.ts";
import { FileRow, MOST_MESSAGE } from "./SwitchDialog.tsx";

export type GitPanel = "files" | "sync";

export interface PopoverProps {
	id: string;
	/** Its title. */
	label: string;
	open: boolean;
	size: GitPanel;
	onOpen(open: boolean): void;
	children: ReactNode;
}

/** A float pane under the Git pane, opened by the button with its `popoverTarget`, or by `open`. The focus is in it while it is open. */
export function GitPopover({ id, label, open, size, onOpen, children }: PopoverProps) {
	const panel = useRef<HTMLDivElement>(null);
	/** Its button is opening it: the browser shows it a moment after it says so. */
	const opening = useRef(false);
	/** It had nothing to give the focus to yet. */
	const empty = useRef(false);
	const held = open && panel.current?.contains(document.activeElement);
	const enter = () => {
		const first = panel.current?.querySelector<HTMLElement>("[data-focus]") ?? panel.current?.querySelector<HTMLElement>("input:not(:disabled), button");
		empty.current = !first;
		(first ?? panel.current)?.focus();
	};
	/** Where the focus goes after it: its button, or the pane when that is gone. */
	const back = () => {
		const pane = panel.current?.closest<HTMLElement>(".git-pane");
		(pane?.querySelector<HTMLElement>(`[popovertarget="${id}"]`) ?? pane)?.focus();
	};
	useLayoutEffect(() => {
		const element = panel.current!, { activeElement } = document;
		const shown = element.matches(":popover-open");
		if (open && !shown && !opening.current) {
			back();
			element.showPopover();
		} else if (!open && shown) element.hidePopover();
		// What had the focus is gone after this draw, or there is something to give it to now.
		else if (open && shown && (held && activeElement === document.body || empty.current && activeElement === element)) enter();
	});
	return (
		<div ref={panel} id={id} popover="auto" className="git-panel" data-size={size} role="dialog" aria-label={label} tabIndex={-1}
			onBeforeToggle={(event) => {
				if (event.newState !== "open") return;
				opening.current = true;
				onOpen(true);
			}}
			onToggle={(event) => {
				opening.current = false;
				if (event.newState === "open") return enter();
				if (document.activeElement === document.body) back();
				onOpen(false);
			}}>
			{open && children}
		</div>
	);
}

export interface FilesPanelProps {
	branch: string;
	/** Absent until the first answer. */
	files: GitFilesResult | undefined;
	/** The remote's word: without one there is no Commit and push. */
	remote?: string;
	ticked: ReadonlySet<string>;
	message: string;
	/** The button whose request runs. */
	pending?: "commit" | "push";
	/** Why the last press did nothing. */
	error?: string;
	onTick(path: string): void;
	onMessage(text: string): void;
	onCommit(push: boolean): void;
	onRetry(): void;
}

export const filesTitle = (branch: string): string => `Uncommitted on ${branch}`;

export function FilesPanel({ branch, files, remote, ticked, message, pending, error, onTick, onMessage, onCommit, onRetry }: FilesPanelProps) {
	const id = useId();
	const off = pending !== undefined || ticked.size === 0 || message.trim() === "";
	const list = files?.ok ? files : undefined;
	return (
		<form className="git-panel-form" onSubmit={(event) => {
			event.preventDefault();
			if (!off) onCommit(false);
		}}>
			<h2 className="git-panel-title">{filesTitle(branch)}</h2>
			<div className="git-panel-body">
				{!files && <p role="status">Reading the files…</p>}
				{files && !files.ok && (
					<div className="git-panel-failed">
						<p role="alert">Couldn't read the files.</p>
						<button type="button" className="button" onClick={onRetry}>Try again</button>
					</div>
				)}
				{list && (list.total === 0 ? <p>Nothing to commit.</p> : (
					<ul className="files-list" aria-label="Uncommitted files">
						{list.files.map((file) => <TickRow key={file.path} file={file} ticked={ticked.has(file.path)} onTick={() => pending || onTick(file.path)} />)}
					</ul>
				))}
				{list && list.total > list.files.length && <p className="files-note">and {countOf(list.total - list.files.length)} more. Commit these first.</p>}
				{list?.settings && <p className="files-note">{settingsLeft(list.settings)}</p>}
			</div>
			{list && list.total > 0 && (
				<div className="git-panel-foot">
					<label className="dialog-field" htmlFor={id}>Commit message</label>
					<input id={id} type="text" className="dialog-input" value={message} maxLength={MOST_MESSAGE} autoComplete="off" aria-required readOnly={pending !== undefined} data-focus onChange={(event) => onMessage(event.target.value)} />
					{error !== undefined && <p className="error git-panel-error" role="alert">{error}</p>}
					{/* aria-disabled, not disabled, so the focus stays. Enter in the field presses the one that submits. */}
					<div className="git-panel-actions">
						{remote !== undefined && <button type="button" className="button" aria-disabled={off || undefined} aria-busy={pending === "push" || undefined} onClick={() => off || onCommit(true)}>Commit and push</button>}
						<button type="submit" className="button button-primary" aria-disabled={off || undefined} aria-busy={pending === "commit" || undefined}>{ticked.size ? `Commit ${counted(ticked.size, "file")}` : "Commit"}</button>
					</div>
				</div>
			)}
		</form>
	);
}

/** A file with its checkbox. Under it, who changed it, or who edits it now: then it can't be ticked. */
function TickRow({ file, ticked, onTick }: { file: GitFile; ticked: boolean; onTick(): void }) {
	const id = useId();
	const line = file.editing !== undefined ? editedBy(file.editing) : file.by && changedBy(file.by);
	return (
		<li className="files-row">
			<label className="files-tick"><input type="checkbox" checked={ticked} disabled={file.editing !== undefined} aria-label={`Commit ${file.path}`} aria-describedby={line ? id : undefined} onChange={onTick} /></label>
			<div className="files-file">
				<FileRow file={file} />
				{line && <p id={id} className="files-by">{line}</p>}
			</div>
		</li>
	);
}

type Listed = Extract<GitFilesResult, { ok: true }>;

/** The ticks on a list that was read again: a file keeps its own only while it holds what was shown. In the first list, every file that can be is ticked. */
export function ticksAfter(shown: Listed | undefined, ticked: ReadonlySet<string>, next: Listed): Set<string> {
	const prints = new Map(shown?.files.map((file) => [file.path, file.print]));
	return new Set(next.files.filter((file) => file.editing === undefined && (!shown || ticked.has(file.path) && prints.get(file.path) === file.print)).map((file) => file.path));
}

/** What the page asked for, as its panel showed it. */
export type Asked = { kind: "commit"; branch: string; remote?: string; push: boolean };

/** What the page knows of its own requests: the one that runs, the open panel, and what the pane says. */
export interface WorkView {
	/** The number of the last request: an answer to an earlier one says nothing. */
	n: number;
	pending?: Asked;
	open?: GitPanel;
	/** Why the last press in the files panel did nothing. */
	error?: string;
	/** What it came to with its panel closed. `files`: its button opens the files panel, with this word on it. */
	alert?: { text: string; files?: "Show files" | "Try again" };
	/** What worked, for a screen reader. */
	said?: string;
}
export const NO_WORK: WorkView = { n: 0 };

export type WorkStep =
	| { type: "open" | "closed"; panel: GitPanel }
	| { type: "go"; asked: Asked }
	/** The request waits for the checkout. */
	| { type: "waits" }
	| { type: "answer"; n: number; result: CommitResult }
	/** Close on the alert, or another action began. */
	| { type: "clear" };

/** One request at a time, and nothing opens after a wait or once the panel was closed: by then the user may be typing. */
export function stepWork(view: WorkView, step: WorkStep): WorkView {
	const { n, pending, open } = view;
	const kept = { n, ...(pending ? { pending } : {}) };
	switch (step.type) {
		case "open": return open === step.panel ? view : { ...kept, open: step.panel };
		case "closed": {
			if (open !== step.panel) return view;
			const { open: _, error: __, ...rest } = view;
			return rest;
		}
		case "go": return pending ? view : { n: n + 1, pending: step.asked, ...(open ? { open } : {}) };
		case "waits": return pending && open ? kept : view;
		case "clear": {
			const { alert: _, said: __, ...rest } = view;
			return rest;
		}
		case "answer": {
			if (step.n !== n || !pending) return view;
			const { result } = step, idle = { n, ...(open ? { open } : {}) };
			if (!result.ok) {
				if (result.canceled) return idle;
				return open === "files" ? { ...idle, error: result.error } : { ...idle, alert: { text: result.error, files: result.moved ? "Show files" : "Try again" } };
			}
			const done = { n, ...(open && open !== "files" ? { open } : {}) }, did = committedFiles(result.committed), { push } = result;
			if (!push || "canceled" in push) return { ...done, said: did };
			if (push.ok) return { ...done, said: `${did}. Pushed ${counted(push.pushed, "commit")} to ${pending.remote}` };
			return { ...done, alert: { text: `${did} on ${pending.branch}. ${pushStopped(push, pending.remote!)}` } };
		}
	}
}

const UNANSWERED = "Lokkit didn't answer. Check the project folder with git log, then try again.";
const NO_LIST: { result?: GitFilesResult; shown?: Listed; ticked: ReadonlySet<string> } = { ticked: new Set() };

/** The commits of this page, for the pane and its panels. `shown`: the pane is in view. `onStart`: a git action begins, so what the pane said before goes. */
export function useGitWork(git: GitState | { unread: true } | undefined, checkout: CheckoutView | undefined, shown: boolean, onStart: () => void) {
	const [view, setView] = useState(NO_WORK);
	const now = useRef(view);
	const [list, setList] = useState(NO_LIST);
	const [message, setMessage] = useState("");
	const [tries, setTries] = useState(0);
	const step = (next: WorkStep) => {
		now.current = stepWork(now.current, next);
		setView(now.current);
	};
	const folder = git && !("unread" in git) ? git : undefined;
	const { branch, head, files, remote, working } = folder ?? {};
	const holder = checkout?.holder, editor = holder && "thread" in holder ? holder.thread : undefined;
	const { pending, open } = view, commits = pending !== undefined, filesOpen = open === "files";
	// Nothing to show on no branch, before the first commit, or while something is under way in the folder.
	const usable = shown && folder !== undefined && branch !== null && head !== null && !folder.busy && !(folder.switching && !folder.switching.waits);
	useEffect(() => {
		if (open && !usable) step({ type: "closed", panel: open });
	}, [open, usable]);
	useEffect(() => {
		if (pending && working?.waits) step({ type: "waits" });
	}, [pending, working?.waits]);
	useEffect(() => {
		if (filesOpen) return () => setList(NO_LIST);
	}, [filesOpen]);
	// Read again when a request ends too: a refused commit's files may be others now. While it runs, the list stays as it was sent.
	useEffect(() => {
		if (!filesOpen || commits && list.result) return;
		let late = false;
		void window.lokkit.gitFiles().catch((): GitFilesResult => ({ ok: false, error: "" })).then((result) => {
			if (!late) setList(({ shown, ticked }) => result.ok ? { result, shown: result, ticked: ticksAfter(shown, ticked, result) } : { result, ticked, ...(shown ? { shown } : {}) });
		});
		return () => {
			late = true;
		};
	}, [filesOpen, commits, branch, head, files, editor, tries]);
	const onCommit = (push: boolean) => {
		const { result, ticked } = list;
		if (now.current.pending || !result?.ok || result.branch === null || result.head === null) return;
		onStart();
		step({ type: "go", asked: { kind: "commit", branch: result.branch, push, ...(remote !== undefined ? { remote } : {}) } });
		const { n } = now.current;
		void window.lokkit.gitCommit({
			branch: result.branch, head: result.head, message, files: result.files.filter((file) => ticked.has(file.path)).map(({ path, print }) => ({ path, print })), ...(push ? { push: true } : {}),
		}).catch((): CommitResult => ({ ok: false, error: UNANSWERED })).then((answer) => {
			// Another may have been written while it waited.
			if (answer.ok) setMessage((text) => text === message ? "" : text);
			step({ type: "answer", n, result: answer });
		});
	};
	const { alert, said, error } = view;
	const filesPanel: FilesPanelProps = {
		branch: branch ?? "", files: list.result, ticked: list.ticked, message, onMessage: setMessage, onCommit,
		...(remote !== undefined ? { remote } : {}), ...(pending ? { pending: pending.push ? "push" : "commit" } : {}), ...(error !== undefined ? { error } : {}),
		onTick: (path) => setList(({ ticked, ...rest }) => {
			const next = new Set(ticked);
			if (!next.delete(path)) next.add(path);
			return { ...rest, ticked: next };
		}),
		onRetry: () => setTries((n) => n + 1),
	};
	return {
		open, said,
		onOpen: (panel: GitPanel, shown: boolean) => step({ type: shown ? "open" : "closed", panel }),
		showFiles: () => step({ type: "open", panel: "files" }),
		clear: () => step({ type: "clear" }),
		/** Cancel on what waits. */
		onCancel: () => void window.lokkit.cancelGitWait(working?.doing === "pull" ? "pull" : "commit"),
		...(alert ? { alert: { text: alert.text, onClose: () => step({ type: "clear" }), ...(alert.files ? { retry: alert.files, onRetry: () => step({ type: "open", panel: "files" }) } : {}) } } : {}),
		files: filesPanel,
	};
}
export type GitWork = ReturnType<typeof useGitWork>;

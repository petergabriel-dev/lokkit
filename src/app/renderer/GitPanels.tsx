// The panels under the Git pane (GitPanels.md, ADR-0054): the uncommitted files with a commit message, and what there is
// to push or to pull. The server checks everything again; the page names the files the user ticked, with a print of what
// it showed. Paths, names and git's words are plain text (rule 10).
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { CheckoutView, CommitResult, GitCommitsResult, GitFile, GitFilesResult, GitState, GitWay, PullRequest, PullResult, PushResult, Said, WayFiles } from "../main/policy.ts";
import { askToMerge, changedBy, clashed, committedFiles, counted, countOf, editedBy, inTheWay, mergesByHand, pushCommand, pushStopped, settingsLeft, signInWords, syncTitle } from "./labels.ts";
import { CodePreview } from "./Preview.tsx";
import { FileRow, MOST_MESSAGE, type SwitchDialogProps } from "./SwitchDialog.tsx";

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
	const held = panel.current?.contains(document.activeElement);
	const enter = () => {
		const first = panel.current?.querySelector<HTMLElement>("[data-focus]") ?? panel.current?.querySelector<HTMLElement>("input:not(:disabled), button");
		empty.current = !first;
		(first ?? panel.current)?.focus();
	};
	/** Where the focus goes after it: its button, or the pane's first one when that is gone. */
	const back = () => {
		const pane = panel.current?.closest<HTMLElement>(".git-pane");
		(pane?.querySelector<HTMLElement>(`[popovertarget="${id}"]`) ?? pane?.querySelector("button") ?? pane)?.focus();
	};
	useLayoutEffect(() => {
		const element = panel.current!, { activeElement } = document;
		const shown = element.matches(":popover-open");
		if (open && !shown && !opening.current) {
			back();
			element.showPopover();
		} else if (!open && shown) {
			element.hidePopover();
			// Its own button closed it, and went with what was in it.
			if (held && document.activeElement === document.body) back();
		}
		// What had the focus is gone after this draw, or there is something to give it to now.
		else if (shown && (held && activeElement === document.body || empty.current && activeElement === element)) enter();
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

export interface SyncPanelProps {
	side: GitWay;
	branch: string;
	/** The remote's word: "GitHub". */
	remote: string;
	/** Absent until the first answer. */
	commits: GitCommitsResult | undefined;
	/** What the last press came to, when it didn't work. */
	result?: PushResult | PullResult;
	/** The files that Commit and push committed before this. */
	committed?: number;
	pending: boolean;
	/** The main button, and Try again. */
	onGo(): void;
	/** Cancel while it runs. */
	onCancel(): void;
	onClose(): void;
	/** Ask the conversation: the request for a clash, for its message box. */
	onAsk?(text: string): void;
	/** A conversation merges a clash already. */
	asking?: true;
}

/** Why a push can't come from here: what it found when it was asked, else what the list knows. */
const cannotOf = ({ side, commits, result }: Pick<SyncPanelProps, "side" | "commits" | "result">) => side === "pull" ? undefined : result && "cannot" in result ? result.cannot : commits?.ok ? commits.cannot : undefined;
export const syncName = (props: Pick<SyncPanelProps, "side" | "branch" | "remote" | "commits" | "result">): string => cannotOf(props) ? "Lokkit can't push this project" : syncTitle(props.side, props.branch, props.remote);
/** The files of a clash that the panel names. */
const MOST_CLASHED = 10;

export function SyncPanel(props: SyncPanelProps) {
	const { side, branch, remote, commits, result, committed, pending, onGo, onCancel, onClose, onAsk, asking } = props;
	const about = useId();
	const list = commits?.ok ? commits : undefined, cannot = cannotOf(props);
	const clash = result && "clash" in result ? result.clash : undefined;
	const asks = clash && onAsk && !mergesByHand(clash) ? () => {
		onClose();
		onAsk(askToMerge(branch, clash));
	} : undefined;
	const refused = result && "error" in result && !("ask" in result) ? result : undefined;
	// A branch that moved shows its new commits under the refusal, with the button they are for.
	const lists = !cannot && !clash && (!refused || refused.moved);
	const nothing = list && list.total === 0 && !(side === "push" && list.isNew);
	const main = pending ? side === "push" ? "Pushing…" : "Pulling…"
		: cannot || clash ? undefined
			: refused && !refused.moved || commits && !commits.ok ? "Try again"
				: !list || nothing ? undefined
					: `${side === "push" ? "Push" : "Pull"}${list.total ? ` ${counted(list.total, "commit")}` : ""}`;
	return (
		<div className="git-panel-form">
			<h2 className="git-panel-title">{syncName(props)}</h2>
			<div className="git-panel-body sync-body">
				{committed !== undefined && <p>{committedFiles(committed)} on {branch}.</p>}
				{cannot && <>
					<p>{cannot === "lfs" ? "This project keeps large files in Git LFS. Lokkit can't send those yet, so push from Terminal:" : `git is set up to send ${branch} somewhere else, or to more than one place. Lokkit doesn't do that, so push from Terminal:`}</p>
					<CodePreview code={pushCommand(list?.isNew === true, list?.remote)} />
				</>}
				{refused && <Refusal error={refused.error} remote={remote} {...("said" in refused && refused.said ? { said: refused.said } : {})} />}
				{clash && <>
					<div className="sync-refused" role="alert">
						<p>Pull stopped. Nothing was changed.</p>
						{clash.total === 1 ? <p>{clashed(clash, remote)}</p> : <>
							<p>You and {remote} both changed these files:</p>
							<ul>{clash.files.slice(0, MOST_CLASHED).map((path) => <li key={path}>{path}</li>)}</ul>
							{clash.total > MOST_CLASHED && <p>and {countOf(clash.total - MOST_CLASHED)} more</p>}
						</>}
					</div>
					<p id={about} className="sync-about">{!asks ? "To merge the two versions yourself, run git pull in Terminal." : asking ? "A conversation is merging this already." : "The conversation can merge the two versions and show you the result before it commits."}</p>
				</>}
				{lists && !commits && <p role="status">Reading the commits…</p>}
				{lists && commits && !commits.ok && <p className="error" role="alert">Couldn't read the commits.</p>}
				{lists && list && (nothing ? <p>Nothing to {side}.</p> : <>
					{side === "push" && list.isNew && <p>{branch} isn't on {remote} yet. This puts it there.</p>}
					{side === "pull" && <p className="sync-note">New on {remote}</p>}
					{list.commits.length > 0 && <ul className="sync-commits" aria-label="Commits">{list.commits.map(({ id, title }) => <li key={id}><code>{id.slice(0, 7)}</code><span>{title}</span></li>)}</ul>}
					{list.total > list.commits.length && <p className="sync-note">and {countOf(list.total - list.commits.length)} more</p>}
					{side === "push" && list.hook && <p className="sync-about">This project has a check that runs before a push. Lokkit doesn't run it.</p>}
					{side === "pull" && Boolean(list.ours) && <p className="sync-about">You also have {counted(list.ours!, "commit")} that {remote} doesn't. Lokkit merges the two. If they clash, nothing changes and you see which files.</p>}
				</>)}
			</div>
			{(pending || result || commits) && (
				<div className="git-panel-actions">
					<button type="button" className="button button-quiet" data-focus={!main && !asks || undefined} onClick={pending ? onCancel : onClose}>{pending || main && main !== "Try again" ? "Cancel" : "Close"}</button>
					{/* aria-disabled, not disabled, so the focus stays. */}
					{main && <button type="button" className="button button-primary" data-focus aria-disabled={pending || undefined} aria-busy={pending || undefined} onClick={() => pending || onGo()}>{main}</button>}
					{!main && asks && <button type="button" className="button button-primary" data-focus aria-disabled={asking} aria-describedby={about} onClick={() => asking || asks()}>Ask the conversation</button>}
				</div>
			)}
		</div>
	);
}

/** Why nothing was sent or changed, then what git said about it. */
function Refusal({ error, said, remote }: { error: string; said?: Said; remote: string }) {
	const words = [...(said?.signIn ? [signInWords(remote)] : []), ...(said?.text ? ["Git said:"] : [])].join(" ");
	return (
		<div className="sync-refused" role="alert">
			<p>{error}</p>
			{words && <p>{words}</p>}
			{said?.text && <p className="sync-said">{said.text}</p>}
		</div>
	);
}

/** What the page asked for, as its panel showed it. */
export type Asked = { branch: string; remote?: string } & ({ kind: "commit"; push: boolean } | { kind: "push"; isNew: boolean } | { kind: "pull"; commits: boolean });
/** A pull that clashed with its panel closed. */
type Shows = { result: PullResult; committed?: number };
type PullAsk = WayFiles & { committed?: number };

/** What the page knows of its own requests: the one that runs, the open panel, the dialog, and what the pane says. */
export interface WorkView {
	/** The number of the last request: an answer to an earlier one says nothing. */
	n: number;
	pending?: Asked;
	open?: GitPanel;
	/** The request waited, or its panel was closed while it ran: no dialog opens for it. */
	away?: true;
	/** Why the last press in the files panel did nothing. */
	error?: string;
	/** What the push and pull panel is about, and what its last press came to. */
	way?: GitWay;
	result?: PushResult | PullResult;
	committed?: number;
	/** The files in the way of a pull. */
	dialog?: { ask: PullAsk; branch: string; remote: string; error?: string };
	/** What it came to with its panel closed. `retry`: the panel its button opens, "message" for the files panel, "again" for the same pull. `shows`: what that panel then holds. */
	alert?: { text: string; retry: "files" | "message" | GitWay | "again"; shows?: Shows };
	/** What worked, for a screen reader. */
	said?: string;
}
export const NO_WORK: WorkView = { n: 0 };

export type WorkStep =
	| { type: "open"; panel: GitPanel; way?: GitWay; shows?: Shows }
	| { type: "closed"; panel: GitPanel }
	| { type: "go"; asked: Asked }
	/** The request waits for the checkout. */
	| { type: "waits" }
	| { type: "answer"; n: number; result: CommitResult | PushResult | PullResult }
	/** Close on the dialog. */
	| { type: "stay" }
	/** Close on the alert, or another action began. */
	| { type: "clear" };

/** One request at a time, and nothing opens after a wait or once the panel was closed: by then the user may be typing. */
export function stepWork(view: WorkView, step: WorkStep): WorkView {
	const { n, pending, open, away, way, dialog, committed } = view;
	const kept: WorkView = { n, ...(pending ? { pending } : {}), ...(away ? { away } : {}) };
	switch (step.type) {
		case "open": {
			if (open === step.panel) return view;
			const runs = pending?.kind === "commit" ? pending.push ? "push" as const : undefined : pending?.kind;
			return { ...kept, open: step.panel, ...(step.panel === "sync" ? { way: runs ?? step.way ?? "push", ...step.shows } : {}) };
		}
		case "closed": return open === step.panel ? { ...kept, ...(pending ? { away: true } : {}), ...(dialog ? { dialog } : {}), ...(view.alert ? { alert: view.alert } : {}), ...(view.said !== undefined ? { said: view.said } : {}) } : view;
		case "go": return pending ? view : { n: n + 1, pending: step.asked, ...(open ? { open } : {}), ...(way ? { way } : {}), ...(committed !== undefined && open === "sync" ? { committed } : {}), ...(dialog ? { dialog: { ask: dialog.ask, branch: dialog.branch, remote: dialog.remote } } : {}) };
		case "waits": return pending && !away ? { n, pending, away: true } : view;
		case "stay": return pending ? view : { n };
		case "clear": {
			const { alert: _, said: __, result: ___, ...rest } = view;
			return rest;
		}
		case "answer": return step.n === n && pending ? answered(view, pending, step.result) : view;
	}
}

function answered(view: WorkView, asked: Asked, result: CommitResult | PushResult | PullResult): WorkView {
	const { n, open, away, way, dialog, committed } = view;
	const remote = asked.remote ?? "", did = committed === undefined ? {} : { committed };
	const idle: WorkView = { n, ...(open ? { open } : {}), ...(way ? { way } : {}), ...did };
	if ("canceled" in result) return idle;
	/** A push that sent nothing: in its panel while one is open, else in the pane. `files`: those committed before it. */
	const stopped = (push: Exclude<PushResult, { ok: true }>, files: { committed?: number }): WorkView => {
		if (open === "sync" || open && !away) return "behind" in push ? { n, open: "sync", way: "pull", ...files } : { n, open: "sync", way: "push", result: push, ...files };
		return { n, alert: { text: `${files.committed === undefined ? "" : `${committedFiles(files.committed)} on ${asked.branch}. `}${pushStopped(push, remote)}`, retry: "behind" in push ? "pull" : "push" } };
	};
	if (asked.kind === "commit") {
		const answer = result as CommitResult;
		if (!answer.ok) return open === "files" ? { ...idle, error: answer.error } : { ...idle, alert: { text: answer.error, retry: answer.moved ? "files" : "message" } };
		const { push } = answer, said = committedFiles(answer.committed);
		if (push && !push.ok && !("canceled" in push)) return stopped(push, { committed: answer.committed });
		return push?.ok ? { n, said: `${said}. Pushed ${counted(push.pushed, "commit")} to ${remote}` } : { n, ...(open === "sync" ? { open, way: "push" } : {}), said };
	}
	if (asked.kind === "push") {
		const answer = result as PushResult;
		if (!answer.ok) return stopped(answer, did);
		return { n, said: `Pushed ${answer.pushed || !asked.isNew ? counted(answer.pushed, "commit") : asked.branch} to ${remote}` };
	}
	const answer = result as PullResult, waited = "waited" in answer;
	const first = "committed" in answer && answer.committed !== undefined ? `${committedFiles(answer.committed)}` : undefined;
	if (answer.ok) return { n, said: `${first ? `${first}. ` : ""}${answer.pulled ? `Pulled ${counted(answer.pulled, "commit")} from ${remote}` : "Nothing to pull"}` };
	if ("ask" in answer) {
		if (waited || away && open !== "sync") return { n, alert: { text: inTheWay(answer.ask.committed, asked.branch), retry: "again" } };
		return { n, dialog: { ask: answer.ask, branch: asked.branch, remote, ...(answer.error !== undefined ? { error: answer.error } : {}) } };
	}
	if (open === "sync") return { ...idle, result: answer };
	if ("clash" in answer) return { n, alert: { text: `${first ? `${first} on ${asked.branch}. ` : ""}Pull stopped. Nothing was changed. ${clashed(answer.clash, remote)}`, retry: "pull", shows: { result: answer, ...(answer.committed !== undefined ? { committed: answer.committed } : {}) } } };
	return dialog && !waited ? { n, dialog: { ...dialog, error: answer.error } } : { n, alert: { text: answer.error, retry: "again" } };
}

/** What there is to do with the remote: what runs, else the pull before the push. A branch that the remote doesn't have can be pushed. */
export function wayOf({ branch, remote, ahead, behind, working }: GitState): GitWay | undefined {
	if (working && working.doing !== "commit") return working.doing;
	return branch === null || remote === undefined ? undefined : behind ? "pull" : ahead !== 0 ? "push" : undefined;
}

const UNANSWERED = "Lokkit didn't answer. Check the project folder with git log, then try again.";
const NO_LIST: { result?: GitFilesResult; shown?: Listed; ticked: ReadonlySet<string> } = { ticked: new Set() };

/** The commits, pulls and pushes of this page, for the pane, its panels and the dialog. `shown`: the pane is in view. `onStart`: a git action begins, so what the pane said before goes. */
export function useGitWork(git: GitState | { unread: true } | undefined, checkout: CheckoutView | undefined, shown: boolean, onStart: () => void) {
	const [view, setView] = useState(NO_WORK);
	const now = useRef(view);
	const [list, setList] = useState(NO_LIST);
	const [commits, setCommits] = useState<{ way: GitWay; result: GitCommitsResult }>();
	const [message, setMessage] = useState("");
	const [tries, setTries] = useState(0);
	const step = (next: WorkStep) => {
		now.current = stepWork(now.current, next);
		setView(now.current);
	};
	const folder = git && !("unread" in git) ? git : undefined;
	const { branch, head, files, remote, ahead, behind, working } = folder ?? {};
	const holder = checkout?.holder, editor = holder && "thread" in holder ? holder.thread : undefined;
	const { pending, open, dialog } = view, runs = pending !== undefined, filesOpen = open === "files", way = view.way ?? "push";
	const syncOpen = open === "sync", commitsNow = commits?.way === way ? commits.result : undefined;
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
	useEffect(() => {
		if (syncOpen) return () => setCommits(undefined);
	}, [syncOpen]);
	// Read again when a request ends too: a refused commit's files may be others now. While it runs, the list stays as it was sent.
	useEffect(() => {
		if (!filesOpen || runs && list.result) return;
		let late = false;
		void window.lokkit.gitFiles().catch((): GitFilesResult => ({ ok: false, error: "" })).then((result) => {
			if (!late) setList(({ shown, ticked }) => result.ok ? { result, shown: result, ticked: ticksAfter(shown, ticked, result) } : { result, ticked, ...(shown ? { shown } : {}) });
		});
		return () => {
			late = true;
		};
	}, [filesOpen, runs, branch, head, files, editor, tries]);
	useEffect(() => {
		if (!syncOpen || runs && commitsNow) return;
		let late = false;
		void window.lokkit.gitCommits(way).catch((): GitCommitsResult => ({ ok: false, error: "" })).then((result) => {
			if (!late) setCommits({ way, result });
		});
		return () => {
			late = true;
		};
	}, [syncOpen, way, runs, branch, head, ahead, behind, tries]);
	const asks = dialog !== undefined;
	useEffect(() => {
		if (!asks) return;
		// The panel that asked is closed: the focus goes to its button, or to the pane.
		return () => (document.querySelector<HTMLElement>('.git-pane [popovertarget$="-sync"]') ?? document.querySelector<HTMLElement>(".git-pane button") ?? document.querySelector<HTMLElement>(".git-pane"))?.focus();
	}, [asks]);
	/** Sends it, unless one runs. */
	const send = (asked: Asked, request: () => Promise<CommitResult | PushResult | PullResult>) => {
		if (now.current.pending) return;
		onStart();
		step({ type: "go", asked });
		const { n } = now.current;
		void request().catch(() => ({ ok: false as const, error: UNANSWERED })).then((result) => step({ type: "answer", n, result }));
	};
	const word = remote !== undefined ? { remote } : {};
	const onCommit = (push: boolean) => {
		const { result, ticked } = list;
		if (!result?.ok || result.branch === null || result.head === null) return;
		const { branch, head } = result;
		const chosen = result.files.filter((file) => ticked.has(file.path)).map(({ path, print }) => ({ path, print }));
		send({ kind: "commit", branch, push, ...word }, async () => {
			const answer = await window.lokkit.gitCommit({ branch, head, message, files: chosen, ...(push ? { push: true } : {}) });
			// Another may have been written while it waited.
			if (answer.ok) setMessage((text) => text === message ? "" : text);
			return answer;
		});
	};
	const pull = (branch: string, commit?: PullRequest["commit"]) => send({ kind: "pull", branch, commits: commit !== undefined, ...word }, () => window.lokkit.gitPull({ branch, ...(commit ? { commit } : {}) }));
	const onGo = () => {
		if (now.current.pending) return;
		if (!commitsNow?.ok) {
			step({ type: "clear" });
			setCommits(undefined);
			return setTries((n) => n + 1);
		}
		const { branch, head, isNew } = commitsNow;
		if (way === "pull") pull(branch);
		else send({ kind: "push", branch, isNew: isNew === true, ...word }, () => window.lokkit.gitPush({ branch, head }));
	};
	const { alert, said, error, result, committed } = view, retry = alert?.retry;
	const filesPanel: FilesPanelProps = {
		branch: branch ?? "", files: list.result, ticked: list.ticked, message, onMessage: setMessage, onCommit, ...word,
		...(pending ? { pending: pending.kind === "commit" && !pending.push ? "commit" : "push" } : {}), ...(error !== undefined ? { error } : {}),
		onTick: (path) => setList(({ ticked, ...rest }) => {
			const next = new Set(ticked);
			if (!next.delete(path)) next.add(path);
			return { ...rest, ticked: next };
		}),
		onRetry: () => setTries((n) => n + 1),
	};
	const syncPanel: SyncPanelProps = {
		side: way, branch: branch ?? "", remote: remote ?? "", commits: commitsNow, onGo,
		// Also one that began before the page was drawn anew.
		pending: runs || working !== undefined && !working.waits,
		...(result ? { result } : {}), ...(committed !== undefined ? { committed } : {}),
		onCancel: () => void window.lokkit.gitCancel(),
		onClose: () => step({ type: "closed", panel: "sync" }),
	};
	return {
		open, said,
		onOpen: (panel: GitPanel, shown: boolean) => step(shown ? { type: "open", panel, ...(folder && panel === "sync" ? { way: wayOf(folder) ?? "push" } : {}) } : { type: "closed", panel }),
		showFiles: () => step({ type: "open", panel: "files" }),
		clear: () => step({ type: "clear" }),
		/** Cancel on what waits. */
		onCancel: () => void window.lokkit.cancelGitWait(working?.doing === "pull" ? "pull" : "commit"),
		/** The pull that waits commits first. */
		commitsFirst: pending?.kind === "pull" && pending.commits,
		...(alert ? { alert: {
			text: alert.text, onClose: () => step({ type: "clear" }),
			...(alert.shows ? { retry: "Show" } : retry === "files" ? { retry: "Show files" } : {}),
			onRetry: () => retry === "again" ? branch && pull(branch) : step(retry === "push" || retry === "pull" ? { type: "open", panel: "sync", way: retry, ...(alert.shows ? { shows: alert.shows } : {}) } : { type: "open", panel: "files" }),
		} } : {}),
		files: filesPanel,
		sync: syncPanel,
		...(dialog ? { ask: {
			ask: { ...dialog.ask, remote: dialog.remote }, from: dialog.branch, pending: runs, ...(dialog.error !== undefined ? { error: dialog.error } : {}),
			onSwitch: () => {}, onClose: () => step({ type: "stay" }),
			onCommit: (message: string) => dialog.ask.print !== undefined && pull(dialog.branch, { message, print: dialog.ask.print }),
		} satisfies SwitchDialogProps } : {}),
	};
}
export type GitWork = ReturnType<typeof useGitWork>;

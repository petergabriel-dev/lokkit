// A switch to another branch, as the page asks for it (SwitchDialog.md, ADR-0053): the request, what is said when it
// waits or is refused, and the dialog for files in the way or for open work. The server checks everything; the page only
// names the branch and says what the user saw. Branch names, paths, titles and git's words are plain text (rule 10).
import { useEffect, useId, useRef, useState } from "react";
import type { BranchTarget, GitSwitchRequest, GitState, OpenWork, SwitchAsk, SwitchResult, WayChange, WayFiles } from "../main/policy.ts";
import { Icon } from "./Icon.tsx";
import { openWorkWords, othersComeAlong, switchMoves, turnedUp, wayWords, workIntro } from "./labels.ts";
import { ToolPreview } from "./Preview.tsx";

/** store.ts's MAX_OFFER_MESSAGE. */
export const MOST_MESSAGE = 2000;
const UNANSWERED = "Lokkit didn't answer. Check which branch the project is on, then try again.";

/** The files in the way of a pull from `remote`, its word (GitPanels.tsx). */
export type PullFiles = WayFiles & { remote: string; committed?: number };

export interface SwitchDialogProps {
	ask: SwitchAsk | PullFiles;
	from: string | null;
	/** The dialog's own request runs. */
	pending: boolean;
	/** Why the last press did nothing. */
	error?: string;
	onSwitch(): void;
	onCommit(message: string): void;
	onClose(): void;
}

export function SwitchDialog({ ask, from, pending, error, onSwitch, onCommit, onClose }: SwitchDialogProps) {
	const dialog = useRef<HTMLDialogElement>(null);
	const field = useRef<HTMLInputElement>(null);
	const stay = useRef<HTMLButtonElement>(null);
	const id = useId();
	const [message, setMessage] = useState("");
	useEffect(() => {
		const element = dialog.current;
		if (element && !element.open) element.showModal?.();
		(field.current ?? stay.current)?.focus();
	}, []);
	const pulls = "remote" in ask, to = pulls ? ask.remote : ask.to;
	const files = "files" in ask ? ask : undefined;
	const commits = files?.print !== undefined;
	const along = files ? commits ? othersComeAlong(files.others) : undefined : switchMoves(to, "work" in ask ? ask.along : 0);
	const words = "work" in ask ? [workIntro(ask.work, from, ask.committed !== undefined)] : pulls ? [...(ask.committed ? [`Committed on ${from}.`] : []), ...wayWords({ ...ask, to }, from, "pulling")] : wayWords(ask, from);
	const ready = !commits || message.trim() !== "";
	return (
		<dialog ref={dialog} className="dialog switch-dialog" role={files ? undefined : "alertdialog"} aria-labelledby={`${id}-title`} aria-describedby={`${id}-words`} aria-busy={pending || undefined}
			onCancel={(event) => {
				event.preventDefault();
				if (!pending) onClose();
			}}
			onClose={() => {
				// Chromium closes a dialog itself at a repeated Escape, whatever onCancel says. While the request runs, it comes back.
				if (dialog.current && !dialog.current.open) dialog.current.showModal();
			}}>
			{/* aria-disabled, not disabled, so the focus stays: a press does nothing then. */}
			<form className="dialog-form" onSubmit={(event) => {
				event.preventDefault();
				if (pending || !ready) return;
				if (commits) onCommit(message);
				else if (!files) onSwitch();
			}}>
				<h2 id={`${id}-title`} className="dialog-title">{pulls ? "Commit before you pull" : files ? `Commit before you switch to ${to}` : `Switch to ${to}?`}</h2>
				<div id={`${id}-words`} className="switch-words">{words.map((text) => <p key={text}>{text}</p>)}</div>
				{files ? (
					<ul className="switch-list switch-files" aria-label="Files in the way">
						{files.files.map((file) => <li key={file.path}><FileRow file={file} /></li>)}
						{files.total > files.files.length && <li className="switch-more">and {files.total - files.files.length} more</li>}
					</ul>
				) : <OpenWorkList work={"work" in ask ? ask.work : []} to={to} from={from} />}
				{commits && (
					<label className="dialog-field">
						Commit message, on {from}
						<input ref={field} type="text" className="dialog-input" value={message} maxLength={MOST_MESSAGE} autoComplete="off" aria-required readOnly={pending} onChange={(event) => setMessage(event.target.value)} />
					</label>
				)}
				{along && <p className="switch-along">{along}</p>}
				{error !== undefined && <p className="error switch-error" role="alert">{error}</p>}
				<div className="dialog-actions">
					<button ref={stay} type="button" className="button" aria-disabled={pending || undefined} onClick={() => pending || onClose()}>{files ? commits ? "Cancel" : "Close" : from === null ? "Stay here" : `Stay on ${from}`}</button>
					{(commits || !files) && <button type="submit" className="button button-primary" aria-disabled={pending || !ready || undefined} aria-busy={pending || undefined}>{commits ? pulls ? "Commit and pull" : "Commit and switch" : "Switch"}</button>}
				</div>
			</form>
		</dialog>
	);
}

/** The open work that a switch leaves waiting: each one's title, how far it is, and what happens to it. */
export function OpenWorkList({ work, to, from }: { work: readonly OpenWork[]; to: string; from: string | null }) {
	return (
		<ul className="switch-list switch-work" aria-label="Open work">
			{work.map((row, i) => {
				const { title, state, line } = openWorkWords(row, to, from);
				return (
					<li key={i}>
						<p className="switch-row"><span className="switch-title" title={title}>{title}</span><span className="switch-state">{state}</span></p>
						<p className="switch-line">{line}</p>
					</li>
				);
			})}
		</ul>
	);
}

const WORDS = { binary: "Binary", empty: "Empty", long: "Too long to show" } as const;

/** A file with its changes is the chat's preview row. Without them it is its path, and why: `said`, or what git can't show. */
export function FileRow({ file: { path, diff, word }, said = word && WORDS[word] }: { file: WayChange; said?: string }) {
	if (diff !== undefined) return <ToolPreview row={{ kind: "tool", id: path, name: "Edit", summary: path, state: "ok", diff }} ran={false} />;
	return (
		<div className="preview">
			<div className="preview-head">
				<div className="preview-line">
					<Icon name="file" size="line" />
					<span className="preview-text" title={path}>{path}</span>
					{said && <span className="preview-meta">{said}</span>}
				</div>
			</div>
		</div>
	);
}

/** What the page knows of its own switches: the request it waits for, the dialog, and what the pane says. */
export interface SwitchView {
	/** The number of the last request. An answer to an earlier one, which that one took the place of, says nothing. */
	n: number;
	request?: GitSwitchRequest;
	/** The last request has no answer yet. While it waits for the checkout, another may take its place. */
	pending: boolean;
	waits: boolean;
	dialog?: { ask: SwitchAsk; from: string | null; error?: string };
	alert?: { text: string; target: BranchTarget };
}
export const NO_SWITCH: SwitchView = { n: 0, pending: false, waits: false };

export type SwitchStep =
	/** A press: on a branch, on an order line, or on a dialog's button. */
	| { type: "go"; request: GitSwitchRequest }
	/** The last request waits for the checkout. */
	| { type: "waits" }
	/** `quiet`: whoever pressed says a refusal itself, in place of the pane. */
	| { type: "answer"; n: number; result: SwitchResult; quiet?: boolean }
	/** Cancel, Stay or Close on the dialog, or Close on the pane's alert. */
	| { type: "close" };

/** One request at a time, and no dialog after a wait: by then the user may be typing. */
export function stepSwitch(view: SwitchView, step: SwitchStep): SwitchView {
	const { n, request, pending, waits, dialog } = view;
	switch (step.type) {
		case "go":
			if (pending && !waits) return view;
			// A dialog stays while its own button's request runs, and its last error goes.
			return { n: n + 1, request: step.request, pending: true, waits: false, ...(dialog ? { dialog: { ask: dialog.ask, from: dialog.from } } : {}) };
		case "waits":
			return pending && !waits ? { n, request: request!, pending, waits: true } : view;
		case "answer": {
			if (step.n !== n || !pending) return view;
			const { result } = step;
			const idle = { n, pending: false, waits: false };
			if (result.ok || "canceled" in result) return idle;
			const { to, how, from } = request!;
			const say = (text: string) => step.quiet && !waits ? idle : { ...idle, alert: { text, target: { to, how } } };
			if ("ask" in result) {
				if (waits || result.waited) return say(turnedUp(result.ask, from));
				return { ...idle, dialog: { ask: result.ask, from, ...(result.error !== undefined ? { error: result.error } : {}) } };
			}
			return dialog && !result.waited ? { ...idle, dialog: { ...dialog, error: result.error } } : say(result.error);
		}
		case "close":
			return pending ? view : { n, pending: false, waits: false };
	}
}

/**
 * The switches of this page: one for the pane, its list and the order lines. `conversation`: the live one in view, whose
 * chat says that a switch worked. `go` resolves to a refusal in words, or to nothing once it worked, waits or asks.
 */
export function useSwitch(git: GitState | { unread: true } | undefined, conversation: string | undefined) {
	const [view, setView] = useState(NO_SWITCH);
	const now = useRef(view);
	/** Tells who pressed that the request waits. */
	const waiting = useRef<(() => void) | undefined>(undefined);
	/** What had the focus when the first request went, for when the dialog is gone. */
	const opener = useRef<HTMLElement | null>(null);
	/** Where it goes when that is gone. */
	const elsewhere = useRef<(() => void) | undefined>(undefined);
	const step = (next: SwitchStep) => {
		now.current = stepSwitch(now.current, next);
		setView(now.current);
	};
	const send = async (request: GitSwitchRequest, quiet = false): Promise<string | undefined> => {
		step({ type: "go", request });
		if (now.current.request !== request) return undefined;
		const { n } = now.current;
		const waits = new Promise<undefined>((resolve) => { waiting.current = () => resolve(undefined); });
		const answer = window.lokkit.gitSwitch(request).catch((): SwitchResult => ({ ok: false, error: UNANSWERED })).then((result) => {
			step({ type: "answer", n, result, quiet });
			return result.ok || "ask" in result || result.canceled ? undefined : result.error;
		});
		return Promise.race([answer, waits]);
	};
	const from = git && !("unread" in git) ? git.branch : null;
	const switching = git && !("unread" in git) ? git.switching : undefined;
	const { n, request, dialog, pending, alert } = view;
	useEffect(() => {
		if (!switching?.waits || switching.to !== request?.to || switching.isNew !== (request.how === "new")) return;
		step({ type: "waits" });
		waiting.current?.();
	}, [switching?.waits, switching?.to, switching?.isNew, n]);
	const asks = dialog !== undefined;
	useEffect(() => {
		if (!asks) return;
		return () => {
			// The branch is no button while the switch runs, and an alert's Try again is gone: then the Git pane has the focus.
			if (opener.current?.isConnected) opener.current.focus();
			else if (elsewhere.current) elsewhere.current();
			else (document.querySelector<HTMLElement>(".git-pane button") ?? document.querySelector<HTMLElement>(".git-pane"))?.focus();
		};
	}, [asks]);
	/** With `focusAfter` the caller shows a refusal itself, and says where the focus goes once its button is gone. */
	const go = ({ to, how }: BranchTarget, focusAfter?: () => void) => {
		const { pending, waits } = now.current;
		if (pending && !waits) return Promise.resolve(undefined);
		opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		elsewhere.current = focusAfter;
		return send({ to, how, from, ...(conversation !== undefined ? { conversation } : {}) }, focusAfter !== undefined);
	};
	const close = () => step({ type: "close" });
	/** The dialog's button: the same request again, from the branch it was about, with what the user said. */
	const again = (said: Pick<GitSwitchRequest, "yes" | "commit">) => {
		if (!dialog) return;
		const { to, how } = dialog.ask;
		void send({ to, how, from: dialog.from, ...(conversation !== undefined ? { conversation } : {}), ...said });
	};
	return {
		go, pending,
		...(alert ? { alert: { text: alert.text, onRetry: () => void go(alert.target), onClose: close } } : {}),
		...(dialog ? { ask: {
			...dialog, pending, onClose: close, onSwitch: () => again({ yes: true }),
			onCommit: (message: string) => again("print" in dialog.ask && dialog.ask.print !== undefined ? { commit: { message, print: dialog.ask.print } } : {}),
		} satisfies SwitchDialogProps } : {}),
	};
}

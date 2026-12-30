import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { BranchTarget, BranchView, BranchViews, CheckoutView, GitBranchesResult, GitState, GitWay } from "../main/policy.ts";
import { FilesPanel, filesTitle, GitPopover, type GitWork } from "./GitPanels.tsx";
import { Icon } from "./Icon.tsx";
import { countOf, createFrom, dayOf, duration, switchWait, syncTitle, syncWords, workWait, workWords } from "./labels.ts";
import { useUsage } from "./UsagePanel.tsx";

// The Git pane (GitPane.md): which branch the project folder is on, what is uncommitted there, and what there is to push
// or pull, each a button that opens its panel (GitPanels.tsx). A pick in the list, or a new branch, only asks for the
// switch: the server checks everything (ADR-0053). Names are untrusted: plain text (rule 10).

/** The page asks for a read this long after the last one, while it is shown and has the focus. */
export const READ_MS = 15_000;
/** Back after this long, it asks for a check of the remote too. */
export const AWAY_MS = 10 * 60_000;
/** The longest text the list searches for (policy.ts MAX_BRANCH_QUERY). */
const MOST_QUERY = 200;

/** When the page asks. `look` runs each time the page may have come or gone, and at each tick. */
export function gitReads(ask: { read(): void; check(): void }, now: () => number) {
	let read = 0;
	/** Since when the page isn't shown, or hasn't the focus. */
	let left: number | undefined;
	const reads = () => {
		read = now();
		ask.read();
	};
	return {
		open() {
			reads();
			ask.check();
		},
		look(here: boolean) {
			if (!here) return void (left ??= now());
			if (left !== undefined || now() - read >= READ_MS) reads();
			if (left !== undefined && now() - left >= AWAY_MS) ask.check();
			left = undefined;
		},
	};
}

/** Asks for the reads of this page's project, and for the checks nobody pressed for. What they find comes with the project's state. */
export function useGitReads(project: string | undefined): void {
	useEffect(() => {
		if (project === undefined) return;
		const reads = gitReads({ read: () => void window.lokkit.gitView(), check: () => void window.lokkit.gitFetch(false) }, Date.now);
		let timer: number | undefined;
		// Set again after each look, so a tick is never a few milliseconds short.
		const look = () => {
			window.clearTimeout(timer);
			reads.look(document.visibilityState === "visible" && document.hasFocus());
			timer = window.setTimeout(look, READ_MS);
		};
		reads.open();
		look();
		for (const type of ["focus", "blur"]) window.addEventListener(type, look);
		document.addEventListener("visibilitychange", look);
		return () => {
			window.clearTimeout(timer);
			for (const type of ["focus", "blur"]) window.removeEventListener(type, look);
			document.removeEventListener("visibilitychange", look);
		};
	}, [project]);
}

const BUSY: Record<NonNullable<GitState["busy"]>, string> = {
	merge: "Merge in progress", rebase: "Rebase in progress", "cherry-pick": "Cherry-pick in progress", revert: "Revert in progress",
};

export interface GitPaneProps {
	git: GitState | { unread: true };
	onRead(): void;
	/** `asked`: the user pressed Check now. */
	onCheck(asked: boolean): void;
	onCancelCheck(): void;
	branches(query: string): Promise<GitBranchesResult>;
	onSwitch(target: BranchTarget): void;
	/** Cancel on a switch that waits. */
	onCancelSwitch(): void;
	/** Who holds the checkout, for what waits. */
	checkout?: CheckoutView;
	/** The commits, and the panels. */
	work: Pick<GitWork, "open" | "said" | "onOpen" | "onCancel" | "files">;
	/** Why the last switch, commit, push or pull didn't happen. `retry`: another word for Try again. */
	alert?: { text: string; retry?: string; onRetry?(): void; onClose(): void };
}

export function GitPane({ git, onRead, alert, ...list }: GitPaneProps) {
	const id = useId();
	const { work } = list;
	const pane = useRef<HTMLElement>(null);
	const hadButton = useRef(false);
	// What had the focus can be gone after this draw: Try again when it worked, the list when a merge began elsewhere, or
	// the branch while a switch runs. The pane has the focus then, until there is a button again.
	const held = pane.current?.contains(document.activeElement);
	useLayoutEffect(() => {
		const button = pane.current?.querySelector("button");
		const { activeElement } = document;
		if (held && activeElement === document.body || button && !hadButton.current && activeElement === pane.current) (button ?? pane.current)?.focus();
		hadButton.current = Boolean(button);
	});
	return (
		<section ref={pane} className="git-pane" aria-label="Git" tabIndex={-1}>
			{"unread" in git ? (
				<p className="git-unread">
					Couldn't read git here.
					<button type="button" className="button button-quiet" onClick={onRead}>Try again</button>
				</p>
			) : <Folder git={git} filesId={`${id}-files`} syncId={`${id}-sync`} {...list} />}
			{!("unread" in git) && (
				<>
					<GitPopover id={`${id}-files`} label={filesTitle(git.branch ?? "")} size="files" open={work.open === "files"} onOpen={(open) => work.onOpen("files", open)}>
						<FilesPanel {...work.files} />
					</GitPopover>
					<GitPopover id={`${id}-sync`} label={syncTitle(wayOf(git) ?? "push", git.branch ?? "", git.remote ?? "")} size="sync" open={work.open === "sync"} onOpen={(open) => work.onOpen("sync", open)}>
						<h2 className="git-panel-title">{syncTitle(wayOf(git) ?? "push", git.branch ?? "", git.remote ?? "")}</h2>
					</GitPopover>
				</>
			)}
			{alert && (
				<div className="git-alert" role="alert">
					<p>{alert.text}</p>
					{alert.onRetry && <button type="button" className="button button-quiet" onClick={alert.onRetry}>{alert.retry ?? "Try again"}</button>}
					<button type="button" className="button button-quiet" onClick={alert.onClose}>Close</button>
				</div>
			)}
		</section>
	);
}

/** What there is to do with the remote: what runs, else the pull before the push. A branch that the remote doesn't have can be pushed. */
function wayOf({ branch, remote, ahead, behind, working }: GitState): GitWay | undefined {
	if (working && working.doing !== "commit") return working.doing;
	return branch === null || remote === undefined ? undefined : behind ? "pull" : ahead !== 0 ? "push" : undefined;
}

function Folder({ git, checkout, work, filesId, syncId, onSwitch, onCancelSwitch, ...list }: Omit<GitPaneProps, "onRead" | "alert"> & { git: GitState; filesId: string; syncId: string }) {
	const id = useId();
	const popover = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const { now } = useUsage();
	const { branch, head, files, remote, ahead, behind, switching, working } = git;
	const waits = switching?.waits ? switchWait(switching, checkout?.holder) : working?.waits ? workWait(working, false, checkout?.holder) : undefined;
	/** A push or a pull that runs has its button; a commit has the row. */
	const syncs = working && working.doing !== "commit" && !waits;
	const running = switching && !waits ? `Switching to ${switching.to}…` : working && !waits ? `${workWords(working)}…` : undefined;
	const way = wayOf(git);
	const sync = way && remote !== undefined && branch !== null ? syncWords(way, way === "pull" ? behind : ahead, branch, remote) : undefined;
	const doing = git.busy ? BUSY[git.busy] : head === null ? "No commits yet" : undefined;
	const name = (
		<>
			<Icon name="git-branch" size="line" />
			<span className="git-name">{branch ?? "No branch"}</span>
			{branch === null && head !== null && <span className="git-commit">{head.slice(0, 7)}</span>}
		</>
	);
	// Always there, so what comes into it is announced.
	const change = (
		<div role="status">
			{waits ? (
				<div className="git-wait">
					<p><strong>{waits.what}</strong> {waits.when}</p>
					<button type="button" className="button button-quiet" onClick={switching ? onCancelSwitch : work.onCancel}>Cancel</button>
				</div>
			) : running !== undefined ? <p className={syncs ? "visually-hidden" : "git-work"}><span className="git-running">{running}</span></p>
				: work.said !== undefined && <p className="visually-hidden">{work.said}</p>}
		</div>
	);
	// There is no list of branches while something is under way, nor before the first commit.
	if (doing || switching && !waits) return <><p className="git-branch">{name}</p>{!switching && <p className="git-work">{doing}</p>}{change}</>;
	// This puts the focus back on the branch, before a dialog takes it from there.
	const close = () => popover.current?.hidePopover();
	return (
		<>
			<button type="button" className="button button-quiet git-branch" popoverTarget={id} aria-label={branch === null ? undefined : `Branch: ${branch}`} aria-haspopup="dialog" aria-expanded={open}>
				{name}
				<Icon name="chevron-down" size="line" />
			</button>
			{!waits && (running === undefined || syncs) && (
				<div className="git-counts" data-wide={files > 999 || undefined}>
					{files && branch !== null ? (
						<button type="button" className="button button-quiet" popoverTarget={filesId} aria-label={`${countOf(files)} uncommitted file${files === 1 ? "" : "s"}`} aria-haspopup="dialog" aria-expanded={work.open === "files"}>{countOf(files)} uncommitted</button>
					) : <span>{files ? `${countOf(files)} uncommitted` : "Nothing to commit"}</span>}
					{syncs ? (
						<button type="button" className="button" popoverTarget={syncId} aria-label={`${workWords(working)} ${way === "pull" ? "from" : "to"} ${remote}`} aria-haspopup="dialog" aria-expanded={work.open === "sync"}>
							<Icon name="loader-circle" size="line" />{running}
						</button>
					) : sync && (
						<button type="button" className="button" popoverTarget={syncId} aria-label={sync.name} aria-haspopup="dialog" aria-expanded={work.open === "sync"}>
							<Icon name={way === "pull" ? "arrow-down" : "arrow-up"} size="line" />{sync.text}
						</button>
					)}
				</div>
			)}
			{change}
			<div ref={popover} id={id} popover="auto" className="branch-list" role="dialog" aria-label="Branches"
				onBeforeToggle={(event) => event.newState === "open" && setOpen(true)}
				onToggle={(event) => {
					if (event.newState !== "open") return setOpen(false);
					event.currentTarget.querySelector("input")?.focus();
					list.onCheck(false);
				}}>
				{open && <BranchList git={git} now={now} {...list} onClose={close} onSwitch={(target) => {
					close();
					onSwitch(target);
				}} />}
			</div>
		</>
	);
}

export interface BranchListProps extends Pick<GitPaneProps, "onCheck" | "onCancelCheck" | "branches" | "onSwitch"> {
	git: GitState;
	now: Date;
	/** The current branch was picked. */
	onClose(): void;
}

/** The list's own content: a field, the groups, and a foot with the check of the remote. */
export function BranchList({ git, now, branches, onCheck, onCancelCheck, onSwitch, onClose }: BranchListProps) {
	const field = useRef<HTMLInputElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const [query, setQuery] = useState("");
	const [unfolded, setUnfolded] = useState(false);
	const [tries, setTries] = useState(0);
	/** The last answer, with the text it is for. It stays until the next one. */
	const [found, setFound] = useState<{ query: string; result: GitBranchesResult }>();
	const { branch, head, remote, check } = git;
	useEffect(() => {
		let late = false;
		void branches(query).catch(() => ({ ok: false as const, error: "" })).then((result) => {
			if (!late) setFound({ query, result });
		});
		return () => {
			late = true;
		};
	}, [query, tries, branch, head, check?.at, check?.failed]);
	const onKeyDown = (event: KeyboardEvent) => {
		const { key, target } = event;
		if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		if (key === "Enter" && target === field.current) {
			event.preventDefault();
			// Never by an answer to another text.
			if (query !== "" && found?.query === query) content.current?.querySelector<HTMLElement>(".branch-row[data-enter]")?.click();
		} else if (key === "ArrowDown" || key === "ArrowUp") {
			// From the field into the rows and back. A muted row is text, so it is passed over.
			const stops = [field.current, ...content.current!.querySelectorAll<HTMLElement>("button.branch-row")];
			const at = stops.indexOf(target as HTMLElement);
			if (at === -1) return;
			event.preventDefault();
			stops[at + (key === "ArrowDown" ? 1 : -1)]?.focus();
		}
	};
	return (
		<div ref={content} className="branch-content" onKeyDown={onKeyDown}>
			<div className="branch-find">
				<input ref={field} className="dialog-input" type="text" aria-label="Find or create a branch" placeholder="Find or create a branch" maxLength={MOST_QUERY} spellCheck={false} autoComplete="off" value={query}
					onChange={(event) => {
						const text = event.target.value;
						// A search looks in the fold too; the user can still close it.
						if (!text !== !query) setUnfolded(text !== "");
						setQuery(text);
					}} />
			</div>
			<BranchGroups {...(found ?? { query })} {...(remote !== undefined ? { remote } : {})} git={git} now={now} unfolded={unfolded} onSwitch={onSwitch} onClose={onClose} onFold={() => setUnfolded(!unfolded)}
				onRetry={() => {
					// Its button goes when it works.
					field.current?.focus();
					setTries(tries + 1);
				}} />
			{check && (
				<div className="branch-foot">
					{/* Only a check that starts, ends or fails is announced, not each minute that passes. */}
					<p>
						<span role="status">{check.running ? `Checking ${remote}…` : check.failed ? `Couldn't check ${remote}` : check.at ? `Checked ${remote}` : ""}</span>
						{!check.running && !check.failed && check.at && ` ${checkedAgo(check.at, now)}`}
					</p>
					{/* One button, so it keeps the focus. A double click on Check now doesn't cancel it. */}
					<button type="button" className="button button-quiet" onClick={(event) => {
						if (event.detail > 1) return;
						if (check.running) onCancelCheck();
						else onCheck(true);
					}}>{check.running ? "Cancel" : "Check now"}</button>
				</div>
			)}
		</div>
	);
}

/** "just now" in the first minute, then "2 min ago" and "3 h ago". */
function checkedAgo(at: string, now: Date): string {
	const words = duration(now.getTime() - Date.parse(at));
	return words === "just now" ? words : `${words} ago`;
}

export interface BranchGroupsProps extends Pick<BranchListProps, "onSwitch" | "onClose"> {
	/** Where a new branch would start. */
	git: Pick<GitState, "branch" | "head" | "files">;
	query: string;
	/** What the server found for that text; absent until its first answer. */
	result?: GitBranchesResult;
	remote?: string;
	now: Date;
	/** The branches already in the default one show. */
	unfolded: boolean;
	onFold(): void;
	onRetry(): void;
}

export function BranchGroups({ query, result, remote, git, now, unfolded, onSwitch, onClose, onFold, onRetry }: BranchGroupsProps) {
	const id = useId();
	const base = result?.ok ? result.base : undefined;
	const create = result?.ok ? result.create : undefined;
	/** The row that Enter in the field takes: the first in sight that can be picked, else the new branch. */
	const first = result?.ok && query !== "" ? [...result.recent.rows, ...result.remote.rows, ...(unfolded ? result.merged.rows : [])].find((row) => placeOf(row) === undefined) : undefined;
	const group = (key: string, name: ReactNode, { rows, total }: BranchViews, shown = true) => rows.length > 0 && (
		<div className="branch-group">
			{name}
			{shown && <ul aria-labelledby={`${id}-${key}`}>{rows.map((row) => <Row key={row.name} row={row} base={base} now={now} first={row === first} onPick={() => row.current ? onClose() : onSwitch({ to: row.name, how: key === "remote" ? "remote" : "here" })} />)}</ul>}
			{shown && total > rows.length && <p className="branch-more">and {total - rows.length} more. Search to find them.</p>}
		</div>
	);
	const none = result?.ok && query !== "" && !(create && "name" in create) && result.recent.total + result.remote.total + result.merged.total === 0;
	return (
		<div className="branch-groups">
			<div className="branch-note" role="status">
				{none ? <p>No branch matches “{query}”.</p> : result && !result.ok && <p>Couldn't list the branches.</p>}
			</div>
			{result && !result.ok && <button type="button" className="button button-quiet branch-retry" onClick={onRetry}>Try again</button>}
			{create && ("name" in create ? (
				<button type="button" className="branch-row branch-create" tabIndex={-1} data-enter={first ? undefined : true} onClick={() => onSwitch({ to: create.name, how: "new" })}>
					<span className="branch-words">
						<span className="branch-name">Create “{create.name}”</span>
						<span className="branch-about">{createFrom(git)}</span>
					</span>
					<Icon name="plus" size="line" />
				</button>
			) : <p className="branch-refused" role="alert">{create.refused}</p>)}
			{result?.ok && <>
				{group("recent", <h3 id={`${id}-recent`}>Recent</h3>, result.recent)}
				{group("remote", <h3 id={`${id}-remote`}>On {remote} only</h3>, result.remote)}
				{group("merged", (
					<button type="button" className="pane-fold" aria-expanded={unfolded} onClick={onFold}>
						<Icon name="chevron-right" size="line" />
						<span id={`${id}-merged`} className="branch-fold">Already in {base}</span>
						<span className="branch-count">{result.merged.total}</span>
					</button>
				), result.merged, unfolded)}
			</>}
		</div>
	);
}

/** Where else a branch is open. git has a branch in one folder at a time, so it can't be picked here. */
const placeOf = ({ worktree, lokkit }: BranchView): string | undefined => lokkit ? "Lokkit is working on it" : worktree !== undefined ? `Open in another folder: ${worktree}` : undefined;

/** A branch. Outside the Tab order: the arrows go there from the field. One that is open elsewhere is muted text, and its line says where. */
function Row({ row, base, now, first, onPick }: { row: BranchView; base: string | undefined; now: Date; first: boolean; onPick(): void }) {
	const { name, at, current, ahead } = row;
	const place = placeOf(row);
	const words = (
		<span className="branch-words">
			<span className="branch-name">{name}</span>
			<span className="branch-about">{place ?? `${dayOf(at, now)}${ahead ? ` · ${ahead} commit${ahead === 1 ? "" : "s"} not in ${base}` : ""}`}</span>
		</span>
	);
	if (place !== undefined) return <li className="branch-row" data-elsewhere>{words}</li>;
	return (
		<li>
			<button type="button" className="branch-row" tabIndex={-1} aria-current={current ? "true" : undefined} data-enter={first || undefined} onClick={onPick}>
				{words}
				{current && <Icon name="check" size="line" />}
			</button>
		</li>
	);
}

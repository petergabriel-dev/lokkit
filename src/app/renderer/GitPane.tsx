import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { BranchView, BranchViews, GitBranchesResult, GitState } from "../main/policy.ts";
import { Icon } from "./Icon.tsx";
import { dayOf, duration } from "./labels.ts";
import { useUsage } from "./UsagePanel.tsx";

// The Git pane (GitPane.md): which branch the project folder is on, what is uncommitted there, and what there is to push
// or pull. It only shows (piece 1 of 5). Names are untrusted: plain text, on one line (rule 10).

/** The page asks for a read this long after the last one, while it is shown and has the focus. */
export const READ_MS = 15_000;
/** Back after this long, it asks for a check of the remote too. */
export const AWAY_MS = 10 * 60_000;
/** The longest text the list searches for (policy.ts MAX_BRANCH_QUERY). */
const MOST_QUERY = 200;
/** git.ts counts the uncommitted files up to here. */
const MOST_FILES = 5000;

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
}

export function GitPane({ git, onRead, ...list }: GitPaneProps) {
	const pane = useRef<HTMLElement>(null);
	// What had the focus can be gone after this draw: Try again when it worked, or the list when a merge began elsewhere.
	const held = pane.current?.contains(document.activeElement);
	useLayoutEffect(() => {
		if (held && document.activeElement === document.body) (pane.current?.querySelector("button") ?? pane.current)?.focus();
	});
	return (
		<section ref={pane} className="git-pane" aria-label="Git" tabIndex={-1}>
			{"unread" in git ? (
				<p className="git-unread">
					Couldn't read git here.
					<button type="button" className="button button-quiet" onClick={onRead}>Try again</button>
				</p>
			) : <Folder git={git} {...list} />}
		</section>
	);
}

function Folder({ git, ...list }: { git: GitState } & Pick<GitPaneProps, "onCheck" | "onCancelCheck" | "branches">) {
	const id = useId();
	const [open, setOpen] = useState(false);
	const { now } = useUsage();
	const { branch, head, files, remote, ahead, behind } = git;
	const doing = git.busy ? BUSY[git.busy] : head === null ? "No commits yet" : undefined;
	const name = (
		<>
			<Icon name="git-branch" size="line" />
			<span className="git-name">{branch ?? "No branch"}</span>
			{branch === null && head !== null && <span className="git-commit">{head.slice(0, 7)}</span>}
		</>
	);
	// There is no list of branches while something is under way, nor before the first commit.
	if (doing) return <><p className="git-branch">{name}</p><p className="git-work">{doing}</p></>;
	return (
		<>
			<button type="button" className="button button-quiet git-branch" popoverTarget={id} aria-label={branch === null ? undefined : `Branch: ${branch}`} aria-haspopup="dialog" aria-expanded={open}>
				{name}
				<Icon name="chevron-down" size="line" />
			</button>
			<p className="git-work">
				<span className="git-files">{files > MOST_FILES ? `${MOST_FILES}+ uncommitted` : files ? `${files} uncommitted` : "Nothing to commit"}</span>
				{behind ? <span className="git-sync"><Icon name="arrow-down" size="line" /><span>{behind} to pull</span></span>
					: ahead ? <span className="git-sync"><Icon name="arrow-up" size="line" /><span>{ahead} to push</span></span>
						: remote !== undefined && branch !== null && ahead === undefined && <span className="git-sync"><span>Not on {remote}</span></span>}
			</p>
			<div id={id} popover="auto" className="branch-list" role="dialog" aria-label="Branches"
				onBeforeToggle={(event) => event.newState === "open" && setOpen(true)}
				onToggle={(event) => {
					if (event.newState !== "open") return setOpen(false);
					event.currentTarget.querySelector("input")?.focus();
					list.onCheck(false);
				}}>
				{open && <BranchList git={git} now={now} {...list} />}
			</div>
		</>
	);
}

export interface BranchListProps extends Pick<GitPaneProps, "onCheck" | "onCancelCheck" | "branches"> {
	git: GitState;
	now: Date;
}

/** The list's own content: a field, the groups, and a foot with the check of the remote. */
export function BranchList({ git, now, branches, onCheck, onCancelCheck }: BranchListProps) {
	const field = useRef<HTMLInputElement>(null);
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
	return (
		<>
			<div className="branch-find">
				<input ref={field} className="dialog-input" type="text" aria-label="Find a branch" placeholder="Find a branch" maxLength={MOST_QUERY} spellCheck={false} autoComplete="off" value={query}
					onChange={(event) => {
						const text = event.target.value;
						// A search looks in the fold too; the user can still close it.
						if (!text !== !query) setUnfolded(text !== "");
						setQuery(text);
					}} />
			</div>
			<BranchGroups {...(found ?? { query })} {...(remote !== undefined ? { remote } : {})} now={now} unfolded={unfolded} onFold={() => setUnfolded(!unfolded)}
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
		</>
	);
}

/** "just now" in the first minute, then "2 min ago" and "3 h ago". */
function checkedAgo(at: string, now: Date): string {
	const words = duration(now.getTime() - Date.parse(at));
	return words === "just now" ? words : `${words} ago`;
}

export interface BranchGroupsProps {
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

export function BranchGroups({ query, result, remote, now, unfolded, onFold, onRetry }: BranchGroupsProps) {
	const id = useId();
	const base = result?.ok ? result.base : undefined;
	const group = (key: string, name: ReactNode, { rows, total }: BranchViews, shown = true) => rows.length > 0 && (
		<div className="branch-group">
			{name}
			{shown && <ul aria-labelledby={`${id}-${key}`}>{rows.map((row) => <Row key={row.name} row={row} base={base} now={now} />)}</ul>}
			{shown && total > rows.length && <p className="branch-more">and {total - rows.length} more. Search to find them.</p>}
		</div>
	);
	const none = result?.ok && query !== "" && result.recent.total + result.remote.total + result.merged.total === 0;
	return (
		<div className="branch-groups">
			<div className="branch-note" role="status">
				{none ? <p>No branch matches “{query}”.</p> : result && !result.ok && <p>Couldn't list the branches.</p>}
			</div>
			{result && !result.ok && <button type="button" className="button button-quiet branch-retry" onClick={onRetry}>Try again</button>}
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

/** A branch. It can't be picked yet. One that is open elsewhere is muted, and its line says where. */
function Row({ row: { name, at, current, ahead, worktree, lokkit }, base, now }: { row: BranchView; base: string | undefined; now: Date }) {
	const elsewhere = lokkit ? "Lokkit is working on it" : worktree !== undefined ? `Open in another folder: ${worktree}` : undefined;
	return (
		<li className="branch-row" aria-current={current ? "true" : undefined} data-elsewhere={elsewhere === undefined ? undefined : true}>
			<span className="branch-words">
				<span className="branch-name">{name}</span>
				<span className="branch-about">{elsewhere ?? `${dayOf(at, now)}${ahead ? ` · ${ahead} commit${ahead === 1 ? "" : "s"} not in ${base}` : ""}`}</span>
			</span>
			{current && <Icon name="check" size="line" />}
		</li>
	);
}

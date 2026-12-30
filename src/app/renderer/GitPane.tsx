import { useEffect, useLayoutEffect, useRef } from "react";
import type { GitBranchesResult, GitState } from "../main/policy.ts";
import { Icon } from "./Icon.tsx";

// The Git pane (GitPane.md): which branch the project folder is on, what is uncommitted there, and what there is to push
// or pull. It only shows (piece 1 of 5). Names are untrusted: plain text, on one line (rule 10).

/** The page asks for a read this long after the last one, while it is shown and has the focus. */
export const READ_MS = 15_000;
/** Back after this long, it asks for a check of the remote too. */
export const AWAY_MS = 10 * 60_000;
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

export function GitPane({ git, onRead }: GitPaneProps) {
	const pane = useRef<HTMLElement>(null);
	/** Try again was pressed. When it works its button is gone, so the focus goes to what took its place. */
	const tried = useRef(false);
	const unread = "unread" in git;
	useLayoutEffect(() => {
		if (unread || !tried.current) return;
		tried.current = false;
		if (document.activeElement === document.body) (pane.current?.querySelector("button") ?? pane.current)?.focus();
	}, [unread]);
	return (
		<section ref={pane} className="git" aria-label="Git" tabIndex={-1}>
			{unread ? (
				<p className="git-unread">
					Couldn't read git here.
					<button type="button" className="button button-quiet" onClick={() => {
						tried.current = true;
						onRead();
					}}>Try again</button>
				</p>
			) : <Folder git={git} />}
		</section>
	);
}

function Folder({ git }: { git: GitState }) {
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
			<button type="button" className="button button-quiet git-branch" aria-label={branch === null ? undefined : `Branch: ${branch}`} aria-haspopup="dialog" aria-expanded={false}>
				{name}
				<Icon name="chevron-down" size="line" />
			</button>
			<p className="git-work">
				<span className="git-files">{files > MOST_FILES ? `${MOST_FILES}+ uncommitted` : files ? `${files} uncommitted` : "Nothing to commit"}</span>
				{behind ? <span className="git-sync"><Icon name="arrow-down" size="line" /><span>{behind} to pull</span></span>
					: ahead ? <span className="git-sync"><Icon name="arrow-up" size="line" /><span>{ahead} to push</span></span>
						: remote !== undefined && branch !== null && ahead === undefined && <span className="git-sync"><span>Not on {remote}</span></span>}
			</p>
		</>
	);
}

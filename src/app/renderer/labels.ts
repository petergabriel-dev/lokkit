import type { CheckoutView, CheckoutWait, Cli, GitState, GitWay, KeptFiles, Mode, OpenWork, OrderPhase, PushResult, SwitchAsk, Switching, Working } from "../main/policy.ts";

export const CLI_LABELS: Record<Cli, string> = { claude: "Claude Code", codex: "Codex" };
/** The agents, in the order they're listed. */
export const CLIS: readonly Cli[] = ["claude", "codex"];
/** An agent as a select lists it: its name, and why it can't start: its program wasn't found (L30), or it isn't signed in. One still being checked has no mark. */
export const agentOption = (cli: Cli, connected: readonly Cli[], missing: readonly Cli[] = [], checking: readonly Cli[] = []): string =>
	missing.includes(cli) ? `${CLI_LABELS[cli]} (not found)` : connected.includes(cli) || checking.includes(cli) ? CLI_LABELS[cli] : `${CLI_LABELS[cli]} (not signed in)`;
export const MODE_LABELS: Record<Mode, string> = { plan: "Plan", build: "Build", home: "Conversation" };

/**
 * M10a: a merge or docs setup that waits for the checkout, from the project's state: who holds it (a conversation's
 * name as plain text, or "Lokkit") and the block's line. Undefined when it doesn't wait. The window only shows it:
 * the main process decides when the action runs.
 */
export function checkoutWait(checkout: CheckoutView | undefined, wait: Extract<CheckoutWait, { build: string } | { docs: true }>): { name: string; line: string } | undefined {
	const merge = "build" in wait;
	if (!checkout || !(merge ? checkout.merges.includes(wait.build) : checkout.docs === true)) return undefined;
	const it = merge ? "merge" : "setup";
	const holder = checkout.holder;
	if (holder && "thread" in holder) {
		const name = plain(holder.name);
		return { name, line: `${name} is editing. This ${it} starts when the checkout is free; nothing has changed yet.` };
	}
	if (holder) {
		const doing = { docs: "setting up the docs", commit: "committing", switch: "switching branches", pull: "pulling new commits", merge: merge ? "merging another Build" : "merging a Build" }[holder.lokkit];
		return { name: "Lokkit", line: `Lokkit is ${doing}. This ${it} starts when it ends; nothing has changed yet.` };
	}
	return { name: "", line: `This ${it} starts when the checkout is free; nothing has changed yet.` };
}

/**
 * M10c: a commit that waits for the checkout (Chat.md, "M10c: CommitOfferCard", Waiting): the block's line,
 * or undefined when it doesn't wait. A conversation's name is plain text.
 */
export function offerWait(checkout: CheckoutView | undefined, id: string): { line: string } | undefined {
	if (!checkout?.commits?.includes(id)) return undefined;
	const holder = checkout.holder;
	if (holder && "thread" in holder) return { line: `${plain(holder.name)} is editing the checkout. The commit goes in when its turn ends; nothing has changed yet.` };
	if (holder) {
		const doing = { docs: "setting up the docs", commit: "committing another offer", switch: "switching branches", pull: "pulling new commits", merge: "merging a Build" }[holder.lokkit];
		return { line: `Lokkit is ${doing}. The commit goes in when it ends; nothing has changed yet.` };
	}
	return { line: "The commit goes in when the checkout is free; nothing has changed yet." };
}

/** M10a: a conversation's name: its title, or its agent and the day it was last active. */
export function conversationName(thread: { cli: Cli; title?: string; lastActiveAt: string }): string {
	return thread.title ?? `${CLI_LABELS[thread.cli]} · ${when(thread.lastActiveAt)}`;
}

/** M10a: a conversation's hold on the project's checkout, in words: its list row's second line, and its header's chip. */
export const CHECKOUT_LABELS = { holds: "Holds the checkout", waits: "Waiting for the checkout" } as const;
const storedLabels = { ...MODE_LABELS, discuss: "Discuss", code: "Code" };
/** What a session in each mode may change, as its panel header says it: Lokkit tells it, the sandbox doesn't enforce it (ADR-0022). */
export const MODE_LIMITS: Record<Mode, string> = {
	plan: "full access: told not to change the project",
	build: "full access: told to stay in its worktree",
	home: "full access: claims the checkout before editing; you commit",
};

/** A large feature's title as a sentence starts with it: it's written as one would after "the". */
export const featureTitle = (title: string): string => title.charAt(0).toUpperCase() + title.slice(1);

/** "1, 2 and 3". */
export const list = new Intl.ListFormat("en-GB");

/** A Build thread's progress and state, from the project's state. */
export interface BuildProgress {
	/** Tasks committed, of `total`. */
	done: number;
	total: number;
	ready: boolean;
	needsUser?: { reason: string };
	/** Its agent proposed a change to its plan (ADR-0018). */
	planChange?: PlanChangeState;
	status: "active" | "merged" | "discarded";
}

/** A waiting plan change, as a Build's view carries it: never the proposal itself. */
export interface PlanChangeState {
	reason: string;
	/** The planner was opened with it. */
	delivered: boolean;
	/** Why Lokkit couldn't open the planner. */
	error?: string;
	/** The planner's revision, waiting for the user's approval. */
	revision?: string;
}

export type BuildState = "" | "merged" | "discarded" | "plan change" | "needs you" | "ready to review" | "paused";

/** Agent and error text as one plain line: no control characters, whatever it contains (invariant 10). */
/**
 * M9c: how long Lokkit must be in the background before a return gathers Home's open work under
 * "What now?". A project's default in Settings → Defaults; the store checks it, and the window reads it.
 */
export const AWAY_MINUTES = { min: 1, max: 240, default: 5 } as const;
/** A whole number of minutes from 1 to 240. */
export const isAwayMinutes = (value: unknown): value is number =>
	typeof value === "number" && Number.isInteger(value) && value >= AWAY_MINUTES.min && value <= AWAY_MINUTES.max;

export const plain = (text: string): string => text.replace(/[\u0000-\u001F\u007F-\u009F]/g, " ");

/**
 * The line a waiting plan change shows, and which buttons go with it: the planner's revision is
 * ready; opening the planner failed; or the Build waits for the planner.
 */
export function planChangeLine(change: PlanChangeState): { kind: "revision" | "failed" | "planner"; text: string } {
	if (change.revision) return { kind: "revision", text: "The planner revised the plan." };
	if (change.error) return { kind: "failed", text: `Lokkit couldn't open the planner: ${plain(change.error)}` };
	return { kind: "planner", text: `Plan change proposed: ${plain(change.reason).trim().replace(/[.\s]+$/, "")}. Waiting for the planner's revision; the planner may be asking you a question in its session.` };
}

/** "Setup command failed (exit 1). See Review.", or undefined when it ran clean or there was none. */
export function setupWarning(setup: { exit: number | null; timedOut: boolean } | undefined): string | undefined {
	if (!setup || (setup.exit === 0 && !setup.timedOut)) return undefined;
	if (setup.timedOut) return "Setup command ran past its time limit and was stopped. See Review.";
	return `Setup command failed${setup.exit === null ? "" : ` (exit ${setup.exit})`}. See Review.`;
}

/**
 * The words after a Build's label: what it waits for, or how it ended. One state, the one the user
 * can act on first. "" while its session runs with nothing to report.
 */
export function buildState(build: BuildProgress, running: boolean): BuildState {
	if (build.status !== "active") return build.status;
	// Nothing in the Build moves until the user decides on its plan change.
	if (build.planChange) return "plan change";
	if (build.needsUser) return "needs you";
	if (build.ready) return "ready to review";
	return running ? "" : "paused";
}

/** A Build's state in words, as the Plans pane and Home's Build rows say it (M9b). */
export const BUILD_STATE_WORDS: Readonly<Record<BuildState, string>> = {
	"": "Building", paused: "Paused", "needs you": "Needs you", "plan change": "Plan change", "ready to review": "Ready to review",
	merged: "Merged", discarded: "Discarded",
};

const LINE_WORDS: Partial<Record<OrderPhase, string>> = { line: "Next to merge", behind: "Waits to merge", conflict: "Fixing a conflict" };

/**
 * Orders: a Build's state in words, with its order's phase: a finished Build an order merges is "Done" (`open`,
 * `next`, `checks`) or "Waiting for you" (`waits`, `away`, `dirty`); a stopped order leaves "Ready to review". One in the line
 * (ADR-0048) says where it stands, also while its agent works on a fix; while Lokkit itself brings it up to date, with
 * its session closed, it is still "Done". `BUILD_STATE_WORDS` stays as it is, since `get_work` uses it.
 */
export function buildWords(state: BuildState, order?: OrderPhase): string {
	if (order === "update" && state === "paused") return "Done";
	if (order !== undefined && order in LINE_WORDS && (state === "" || state === "ready to review")) return LINE_WORDS[order]!;
	if (state !== "ready to review" || order === undefined || order === "stopped") return BUILD_STATE_WORDS[state];
	return order === "waits" || order === "away" || order === "dirty" ? "Waiting for you" : "Done";
}

/**
 * A plan's status in the Plans pane, in words, with its Build's: "Build requested · Codex",
 * "Building · 2/7", "Paused · 2/7", "Needs you · 2/7", "Plan change · 2/7", "Ready to review · 3/3",
 * "Built · merged Dec 11, 4:10 PM", or "Revision for a Build · waiting for your approval".
 */
export function planStatus(
	plan: { status: "draft" | "active" | "completed" | "cleared"; buildRequest?: { cli: Cli } },
	/** With its order's phase, if it has one (Orders). */
	build: (BuildProgress & { live?: boolean; mergedAt?: string; order?: OrderPhase | undefined }) | undefined,
	revision: boolean,
	format: Intl.DateTimeFormat = WHEN,
): string {
	if (plan.status === "draft" && revision) return "Revision for a Build · waiting for your approval";
	if (plan.status === "draft" && plan.buildRequest) return `Build requested · ${CLI_LABELS[plan.buildRequest.cli]}`;
	if (plan.status === "active" && build) return `${buildWords(buildState(build, build.live ?? false), build.order)} · ${build.done}/${build.total}`;
	if (plan.status === "completed" && build?.mergedAt) return `Built · merged ${when(build.mergedAt, format)}`;
	return { draft: "Draft", active: "Active", completed: "Completed", cleared: "Cleared" }[plan.status];
}

/**
 * The Review bar's sentence: "3 commits, ready to go into main", or that main has moved so Lokkit will make a merge
 * commit, then the decisions index Lokkit rebuilds and decision numbers that would be shared. A refusal is a short
 * line; its reason is at the top of the changes.
 */
export function reviewSummary(review: {
	baseBranch: string; commits: readonly unknown[];
	merge: { kind: "ff" | "merge"; regenerate: boolean; duplicateAdrs: string[] } | { refused: string; uncommitted?: boolean };
}): string {
	if ("refused" in review.merge) return review.merge.uncommitted ? "Merge refused. Commit the changes above first." : "Can't merge yet. See why above.";
	const commits = `${review.commits.length} commit${review.commits.length === 1 ? "" : "s"}`;
	const first = review.merge.kind === "ff" ? `${commits}, ready to go into ${review.baseBranch}` : `${commits}. ${review.baseBranch} has moved, so Lokkit will make a merge commit.`;
	const shared = review.merge.duplicateAdrs.map(plain);
	const more = [
		...(review.merge.regenerate ? ["Lokkit will rebuild the decisions index."] : []),
		...(shared.length ? [`${shared.join(", ")} would be used by two decision records: renumber one afterwards.`] : []),
	];
	return more.length ? [first.endsWith(".") ? first : `${first}.`, ...more].join(" ") : first;
}

/**
 * "Dec 10, 4:10 PM": no leading zero on a 12-hour clock (F1). A 24-hour locale keeps its own
 * two-digit hour ("10 Dec, 09:05"), because `hour: "numeric"` would drop that zero too.
 */
export function dateFormat(locale?: string, timeZone?: string): Intl.DateTimeFormat {
	const twelveHour = new Intl.DateTimeFormat(locale, { hour: "numeric", timeZone }).resolvedOptions().hour12;
	return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: twelveHour ? "numeric" : "2-digit", minute: "2-digit", timeZone });
}

const WHEN = dateFormat();

/** An ISO time in the user's locale, or "" when it isn't a date. */
export function when(iso: string, format: Intl.DateTimeFormat = WHEN): string {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? "" : format.format(date);
}

/** How long a run has been working, for the list of projects: "just now" under a minute, "N min" under an hour, then "N h". */
export function duration(ms: number): string {
	const minutes = Math.floor(Math.max(0, ms) / 60_000);
	if (minutes < 1) return "just now";
	return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`;
}

/** How long ago, for the open screen: minutes for the last hour, hours today, then "Yesterday" and the day. "" when it isn't a date. */
export function ago(iso: string, now: Date, locale?: string, timeZone?: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
	const words = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
	if (minutes < 1) return "Just now"; // a clock set back gives a future time
	if (minutes < 60) return words(minutes, "minute");
	const then = dayOf(iso, now, locale, timeZone);
	return then === "Today" ? words(Math.floor(minutes / 60), "hour") : then;
}

/** The day, for the branch list: "Today", "Yesterday", or the date in the user's own format, with its year when it isn't this one. "" when it isn't a date. */
export function dayOf(iso: string, now: Date, locale?: string, timeZone?: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	// Calendar days in the user's time zone; Swedish dates are written 2026-12-18.
	const day = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone });
	const [then, today] = [day.format(date), day.format(now)];
	if (then >= today) return "Today"; // another computer's clock can be ahead
	if (Date.parse(today) - Date.parse(then) === 86_400_000) return "Yesterday";
	return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", ...(then.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }), timeZone }).format(date);
}

/**
 * A note's time in the worker window: "Today, 14:02", "Yesterday, 9:05 AM", else when()'s "Dec 10, 4:10 PM". The
 * clock is the locale's, as in dateFormat. "" when it isn't a date.
 */
export function noteWhen(iso: string, now: Date, locale?: string, timeZone?: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	const day = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone });
	const [then, today] = [day.format(date), day.format(now)];
	const gap = Date.parse(today) - Date.parse(then);
	if (gap !== 0 && gap !== 86_400_000) return when(iso, dateFormat(locale, timeZone));
	const twelveHour = new Intl.DateTimeFormat(locale, { hour: "numeric", timeZone }).resolvedOptions().hour12;
	const time = new Intl.DateTimeFormat(locale, { hour: twelveHour ? "numeric" : "2-digit", minute: "2-digit", timeZone }).format(date);
	return `${gap === 0 ? "Today" : "Yesterday"}, ${time}`;
}

interface ThreadNaming {
	cli: Cli;
	mode: Mode | "discuss" | "code";
	title?: string;
	lastActiveAt: string;
	build?: Pick<BuildProgress, "done" | "total">;
}

/**
 * "Claude Code · Discuss · Dec 10, 2:32 PM": the label of a thread with no title. A Build thread
 * shows its progress where the others show their date, and keeps it under a title:
 * "Claude Code · Build · 2/7".
 */
export function threadLabel(thread: ThreadNaming): string {
	if (thread.build) return `${thread.title ?? `${CLI_LABELS[thread.cli]} · ${storedLabels[thread.mode]}`} · ${thread.build.done}/${thread.build.total}`;
	return thread.title ?? `${CLI_LABELS[thread.cli]} · ${storedLabels[thread.mode]} · ${when(thread.lastActiveAt)}`;
}

/** A plan's thread, without its date: the plan shows only its saved date (F7). */
export function planThreadName(thread: Pick<ThreadNaming, "cli" | "mode" | "title"> | undefined): string {
	if (!thread) return "an unsaved thread";
	return thread.title ?? `${CLI_LABELS[thread.cli]} · ${storedLabels[thread.mode]}`;
}

// --- The switch to another branch (SwitchDialog.md, GitPane.md) ---

/** git.ts counts the uncommitted files up to here. */
export const MOST_FILES = 5000;
/** "3", or "5000+" for more than Lokkit counts. */
export const countOf = (n: number): string => n > MOST_FILES ? `${MOST_FILES}+` : `${n}`;

/** "Your 3 uncommitted files come along.", or nothing without one. */
export const comeAlong = (n: number): string | undefined => n === 0 ? undefined : n === 1 ? "Your uncommitted file comes along." : `Your ${countOf(n)} uncommitted files come along.`;

/** The other files, beside those in the way. */
export const othersComeAlong = (n: number): string | undefined => n === 0 ? undefined : n === 1 ? "Your other uncommitted file doesn't clash and comes along." : `Your other ${countOf(n)} uncommitted files don't clash and come along.`;

type FilesAsk = Extract<SwitchAsk, { files: unknown }>;

/** Why files in the way stop a switch, or a pull from `to`: one paragraph for each reason that applies. */
export function wayWords({ to, total, ignored, settings }: Pick<FilesAsk, "to" | "total" | "ignored" | "settings">, from: string | null, doing: "switching" | "pulling" = "switching"): string[] {
	const kept = (files: KeptFiles | undefined, why: string, then: (them: string) => string) =>
		files ? [`${to} has its own ${files.path}${files.count > 1 ? ` and ${countOf(files.count - 1)} more` : ""}, which ${why}, so ${doing} would overwrite yours. ${then(files.count > 1 ? "them" : "it")}`] : [];
	const rest = total - (ignored?.count ?? 0) - (settings?.count ?? 0);
	const words = [...kept(ignored, "git ignores here", (them) => `Move or rename ${them} first.`), ...kept(settings, "Lokkit never commits", (them) => `Commit or move ${them} with git first.`)];
	if (rest > 0 && (from === null || !words.length)) words.unshift(`${to} has its own version of ${rest === 1 ? "a file" : `${countOf(rest)} files`} you haven't committed, so ${doing} would overwrite your changes. Nothing has changed yet.`);
	return rest > 0 && from === null ? [...words, "You're on no branch, so Lokkit can't commit here. Create a branch first."] : words;
}

/** What the warning says above its rows: work that merges into the branch being left, or planners alone. */
export function workIntro(work: readonly OpenWork[], from: string | null, committed: boolean): string {
	const words = from === null || work.every((row) => row.kind === "planner") ? "These work in the project folder, and its files change when you switch."
		: `These go into ${from}, so they can't merge until you're back on it. Builds that are running keep going.`;
	return committed ? `Committed on ${from}. ${words}` : words;
}

/** Under its rows: what a switch does to the work that starts next, and to the user's files. */
export const switchMoves = (to: string, along: number): string => `New plans and Builds start from ${to} while you're on it. ${comeAlong(along) ?? ""}`.trim();

/** One row of the warning. Titles are agent text (rule 10). */
export function openWorkWords(row: OpenWork, to: string, from: string | null): { title: string; state: string; line: string } {
	const reads = `It reads the project folder, so it sees ${to} from now on.`;
	const title = plain(row.title);
	switch (row.kind) {
		case "build": return { title, state: `${buildWords(row.state, row.ordered ? "open" : undefined)} · ${row.done}/${row.total}`, line: row.ordered ? "You asked to merge it when it's done. That waits until you're back." : "You can review it from any branch." };
		case "ordered": return { title: `${title}${row.more ? ` and ${row.more} more` : ""}`, state: row.planning ? "Planning…" : "Not built yet", line: `You asked to build it. That waits until you're back.${row.planning ? ` ${reads}` : ""}` };
		case "feature": return { title: featureTitle(title), state: `${row.merged} of ${row.total} merged`, line: `It goes into ${from} once, when you're back.` };
		case "planner": return { title, state: "Planning…", line: reads };
	}
}

/** Under "Create “tide-chart”": where the branch starts, and that uncommitted files come along. */
export function createFrom({ branch, head, files }: Pick<GitState, "branch" | "head" | "files">): string {
	const along = files === 0 ? "" : files === 1 ? " Your uncommitted file comes along." : " Your uncommitted files come along.";
	return `From ${branch ?? head?.slice(0, 7)}.${along}`;
}

/** The pane's words for a switch that waits: what it will do, and for whom. A conversation's name is plain text. */
export function switchWait({ to, isNew, commits }: Pick<Switching, "to" | "isNew" | "commits">, holder: CheckoutView["holder"]): { what: string; when: string } {
	return { what: commits ? `Committing, then switching to ${to}` : `${isNew ? "Creating" : "Switching to"} ${to}`, when: whenFree(holder) };
}

/** What an action in the folder waits for. */
function whenFree(holder: CheckoutView["holder"]): string {
	if (holder && "thread" in holder) return `when ${plain(holder.name)} stops editing.`;
	if (!holder) return "when the checkout is free.";
	return `when Lokkit has ${{ merge: "merged a Build", docs: "set up the docs", commit: "committed", switch: "switched branches", pull: "pulled" }[holder.lokkit]}.`;
}

/** On the card of a merged clash: its commit waits for the checkout. */
export const commitWait = (holder: CheckoutView["holder"]): string => `Commits ${whenFree(holder)}`;

/** What the pane says when files or open work turned up while a switch waited: no dialog opens then. */
export function turnedUp(ask: SwitchAsk, from: string | null): string {
	const before = ask.committed ? `Committed ${countOf(ask.committed)} file${ask.committed === 1 ? "" : "s"} on ${from}. ` : "";
	if ("files" in ask) return `${before}Nothing was switched: files ${from === null ? "here" : `on ${from}`} are in the way of ${ask.to}.`;
	return `${before}Nothing was switched: ${ask.work.every((row) => row.kind === "planner") ? "a planner is at work in the project folder" : `open work goes into ${from}`}.`;
}

// --- The commit, the push and the pull (GitPanels.md, GitPane.md) ---

/** "3 files", "1 commit". */
export const counted = (n: number, one: string): string => `${countOf(n)} ${one}${n === 1 ? "" : "s"}`;

/** What the pane says of a commit, a pull or a push that runs. */
export const workWords = ({ doing, count }: Pick<Working, "doing" | "count">): string => doing === "commit" ? `Committing ${counted(count ?? 0, "file")}` : doing === "pull" ? "Pulling" : "Pushing";

/** The pane's words for a commit or a pull that waits. `commits`: the pull commits first. */
export function workWait(working: Pick<Working, "doing" | "count">, commits: boolean, holder: CheckoutView["holder"]): { what: string; when: string } {
	const { doing, count } = working;
	return { what: doing === "pull" ? commits ? "Committing, then pulling" : `Pulling ${counted(count ?? 0, "commit")}` : workWords(working), when: whenFree(holder) };
}

export const committedFiles = (n: number): string => `Committed ${counted(n, "file")}`;

/** The conversations that changed a file. Their names are plain text. */
export function changedBy(names: readonly string[]): string {
	const [first, second] = names.map(plain);
	return `Changed by ${first}${names.length > 2 ? ` and ${names.length - 1} more` : second !== undefined ? ` and ${second}` : ""}`;
}
export const editedBy = (name: string): string => `${plain(name)} is editing this. You can commit it when it's done.`;

/** Agent settings files stay uncommitted. */
export const settingsLeft = ({ path, count }: KeptFiles): string => `Lokkit never commits agent settings files. Commit ${path}${count > 1 ? ` and ${countOf(count - 1)} more` : ""} with git.`;

/** The button at the end of the pane's second row: what it says, and its name for a screen reader. No count: the branch isn't on the remote. */
export function syncWords(way: GitWay, count: number | undefined, branch: string, remote: string): { text: string; name: string } {
	const word = way === "pull" ? "Pull" : "Push";
	return count === undefined ? { text: word, name: `${word} ${branch} to ${remote}` } : { text: `${word} ${count}`, name: `${word} ${counted(count, "commit")} ${way === "pull" ? "from" : "to"} ${remote}` };
}

/** The push and pull panel's title. */
export const syncTitle = (way: GitWay, branch: string, remote: string): string => way === "push" ? `Push ${branch} to ${remote}` : `Pull into ${branch}`;

/** Why a push sent nothing, in one line. */
export function pushStopped(result: Exclude<PushResult, { ok: true }>, remote: string): string {
	return "behind" in result ? `Nothing was sent: ${remote} has new commits.` : "cannot" in result ? "Lokkit can't push this project." : result.error;
}

/** Files on the branch are in the way of a pull that nobody is looking at. `committed`: those it committed first. */
export const inTheWay = (committed: number | undefined, branch: string): string => `${committed ? `${committedFiles(committed)} on ${branch}. ` : ""}Nothing was pulled: files on ${branch} are in the way.`;

/** What both sides changed, in one line. */
export const clashed = ({ files, total }: { files: readonly string[]; total: number }, remote: string): string => `You and ${remote} both changed ${files[0]}${total > 1 ? ` and ${counted(total - 1, "more file")}` : ""}.`;

/** What "Ask the conversation" puts in the message box, for the user to send. */
export const askToMerge = (branch: string, { files, total }: { files: readonly string[]; total: number }): string =>
	`Pull ${branch} and merge the two versions of ${list.format([...files.slice(0, 3), ...(total > 3 ? [counted(total - 3, "more file")] : [])])}. Show me the result before you commit.`;

// As git.ts's isAgentSettings; labels.test.ts keeps them the same.
const AGENT_SETTINGS = /(^|\/)(\.claude(\/settings(\.local)?\.json)?|\.codex(\/.*)?)$/i;
/** Lokkit merges no agent settings file for a conversation, so those stay the user's own. */
// ponytail: only the files the server named (at most 50) are looked at. With one past those, the button shows, and Lokkit refuses the merge with its reason.
export const mergesByHand = ({ files }: { files: readonly string[] }): boolean => files.some((path) => AGENT_SETTINGS.test(path));

/** After a refusal that looks like a sign-in. */
export const signInWords = (remote: string): string => `Lokkit uses the ${remote === "GitHub" ? "GitHub " : ""}sign-in that git has on this Mac.`;

/** The command to copy. A branch's name is never in it, and a remote's only when a shell can't read anything into it. */
export const pushCommand = (isNew: boolean, remote: string | undefined): string => isNew && remote !== undefined && /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/.test(remote) ? `git push -u ${remote} HEAD` : "git push";

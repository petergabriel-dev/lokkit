import type { Cli, Mode } from "../main/policy.ts";

export const CLI_LABELS: Record<Cli, string> = { claude: "Claude Code", codex: "Codex" };
export const MODE_LABELS: Record<Mode, string> = { discuss: "Discuss", plan: "Plan", build: "Build" };
/** What a session in each mode can change, as its panel header says it. */
export const MODE_LIMITS: Record<Mode, string> = {
	discuss: "read-only: can't change the project",
	plan: "read-only: can't change the project",
	build: "can change only its worktree",
};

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
export const plain = (text: string): string => text.replace(/[\u0000-\u001F\u007F-\u009F]/g, " ");

/**
 * The line a waiting plan change shows, and which buttons go with it: the planner's revision is
 * ready; opening the planner failed; or the Build waits for the planner.
 */
export function planChangeLine(change: PlanChangeState): { kind: "revision" | "failed" | "planner"; text: string } {
	if (change.revision) return { kind: "revision", text: "The planner revised the plan." };
	if (change.error) return { kind: "failed", text: `Lokkit couldn't open the planner: ${plain(change.error)}` };
	return { kind: "planner", text: `Plan change proposed: ${plain(change.reason).trim().replace(/[.\s]+$/, "")}. Waiting for the planner's revision.` };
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

interface ThreadNaming {
	cli: Cli;
	mode: Mode;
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
	if (thread.build) return `${thread.title ?? `${CLI_LABELS[thread.cli]} · ${MODE_LABELS[thread.mode]}`} · ${thread.build.done}/${thread.build.total}`;
	return thread.title ?? `${CLI_LABELS[thread.cli]} · ${MODE_LABELS[thread.mode]} · ${when(thread.lastActiveAt)}`;
}

/** A plan's thread, without its date: the plan shows only its saved date (F7). */
export function planThreadName(thread: Pick<ThreadNaming, "cli" | "mode" | "title"> | undefined): string {
	if (!thread) return "an unsaved thread";
	return thread.title ?? `${CLI_LABELS[thread.cli]} · ${MODE_LABELS[thread.mode]}`;
}

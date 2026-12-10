import type { Cli, Mode } from "../main/policy.ts";

export const CLI_LABELS: Record<Cli, string> = { claude: "Claude Code", codex: "Codex" };
export const MODE_LABELS: Record<Mode, string> = { discuss: "Discuss", plan: "Plan", build: "Build" };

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
}

/** "Claude Code · Discuss · Dec 10, 2:32 PM": the label of a thread with no title. */
export function threadLabel(thread: ThreadNaming): string {
	return thread.title ?? `${CLI_LABELS[thread.cli]} · ${MODE_LABELS[thread.mode]} · ${when(thread.lastActiveAt)}`;
}

/** A plan's thread, without its date: the plan shows only its saved date (F7). */
export function planThreadName(thread: Omit<ThreadNaming, "lastActiveAt"> | undefined): string {
	if (!thread) return "an unsaved thread";
	return thread.title ?? `${CLI_LABELS[thread.cli]} · ${MODE_LABELS[thread.mode]}`;
}

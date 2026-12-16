// Notifications from Lokkit's own Build state (row 20, row 65): a banner while no Lokkit window is
// focused, an informational Dock bounce, and a badge counting the events since a window was last
// focused. The text is Lokkit's own: the project's folder name, the plan title cut to 80
// characters, and fixed words; never an agent's reason (invariant 10). No Electron here: main.ts
// passes the calls in, so this runs under plain Node.
import { plain } from "../renderer/labels.ts";

/** What happened to a Build. Discuss and Plan never notify. */
export type NotifyKind = "needsUser" | "ready" | "stopped" | "planChange" | "revision";

export const NOTIFY_WORDS: Readonly<Record<NotifyKind, string>> = {
	needsUser: "needs you",
	ready: "is ready to review",
	stopped: "stopped",
	planChange: "proposes a plan change; its planner may ask you something",
	revision: "has a revision waiting for your approval",
};

export const NOTIFY_TITLE = "Lokkit";
export const MAX_NOTIFY_PLAN_TITLE = 80;

/** M9b: what a planner (a Plan session) did that the user may want to know about. Home, Discuss and Code never notify. */
export type PlannerKind = "asks" | "replied";

export const PLANNER_WORDS: Readonly<Record<PlannerKind, string>> = {
	asks: "a planner is asking you something",
	replied: "a planner replied",
};

/** `<project folder name>: <words>`: only Lokkit's words, never the question, the reply or the thread's title (invariant 10). */
export function plannerBody(folder: string, kind: PlannerKind): string {
	return `${plain(folder)}: ${PLANNER_WORDS[kind]}`;
}

/** `<project folder name>: “<plan title>” <words>`, as one plain line. */
export function notificationBody(folder: string, planTitle: string, kind: NotifyKind): string {
	const chars = Array.from(plain(planTitle).trim());
	const title = chars.length > MAX_NOTIFY_PLAN_TITLE ? `${chars.slice(0, MAX_NOTIFY_PLAN_TITLE - 1).join("").trimEnd()}…` : chars.join("");
	return `${plain(folder)}: “${title}” ${NOTIFY_WORDS[kind]}`;
}

/** The Electron calls a Notifier makes; main.ts passes them in. */
export interface NotifyCalls {
	/** Whether a Lokkit window has focus. */
	focused(): boolean;
	show(title: string, body: string, onClick: () => void): void;
	bounce(): void;
	badge(count: number): void;
}

/** A failure is logged and goes no further: a notification never changes, delays or fails a Build. */
function attempt(what: string, call: () => void): void {
	try {
		call();
	} catch (error) {
		console.error(`lokkit: couldn't ${what}: ${error instanceof Error ? error.message : String(error)}`);
	}
}

export class Notifier {
	readonly #calls: NotifyCalls;
	// Events since a Lokkit window was last focused: the badge.
	#unseen = 0;

	constructor(calls: NotifyCalls) {
		this.#calls = calls;
	}

	/** One Build or planner event. Nothing while a Lokkit window is focused: the user can see it there. */
	post(body: string, onClick: () => void): void {
		let focused = true;
		attempt("check for a focused window", () => (focused = this.#calls.focused()));
		if (focused) return;
		this.#unseen += 1;
		attempt("show a notification", () => this.#calls.show(NOTIFY_TITLE, body, onClick));
		attempt("bounce the Dock icon", () => this.#calls.bounce());
		attempt("set the Dock badge", () => this.#calls.badge(this.#unseen));
	}

	/** A Lokkit window was focused: the badge clears. */
	focus(): void {
		if (this.#unseen === 0) return;
		this.#unseen = 0;
		attempt("clear the Dock badge", () => this.#calls.badge(0));
	}

	get unseen(): number {
		return this.#unseen;
	}
}

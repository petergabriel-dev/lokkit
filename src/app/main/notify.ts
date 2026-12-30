// Notifications from Lokkit's own Build state (row 20, row 65): a banner while no Lokkit window is
// focused, an informational Dock bounce, and a badge counting the events since a window was last
// focused. The text is Lokkit's own: the project's folder name, the plan title cut to 80
// characters, and fixed words; never an agent's reason (invariant 10). No Electron here: main.ts
// passes the calls in, so this runs under plain Node.
import type { NotifySwitch } from "./policy.ts";
import { plain } from "../renderer/labels.ts";

/** What happened to a Build. Discuss and Plan never notify. ADR-0042: an order merged it, or an order stopped. */
export type NotifyKind = "needsUser" | "ready" | "stopped" | "planChange" | "revision" | "orderMerged" | "orderStopped" | "orderWaits" | "orderFolder";

export const NOTIFY_WORDS: Readonly<Record<NotifyKind, string>> = {
	needsUser: "needs you",
	ready: "is ready to review",
	stopped: "stopped",
	planChange: "proposes a plan change; its planner may ask you something",
	revision: "has a revision waiting for your approval",
	// Never the order's reason: the window's order line and the conversation carry it (invariant 10).
	orderMerged: "was merged on your order",
	orderStopped: "order stopped",
	// An order is due and its conversation is closed: it can't go on by itself (D10).
	orderWaits: "is waiting for you to open its conversation",
	// An order's plan or Build is ready, but the project folder is on another branch or has uncommitted files (ADR-0052).
	orderFolder: "is waiting for the project folder",
};

export const NOTIFY_TITLE = "Lokkit";
export const MAX_NOTIFY_PLAN_TITLE = 80;

/** M9b: what a planner (a Plan session) did that the user may want to know about. Home, Discuss and Code never notify. */
export type PlannerKind = "asks" | "replied";

export const PLANNER_WORDS: Readonly<Record<PlannerKind, string>> = {
	asks: "a planner is asking you something",
	replied: "a planner replied",
};

/** A conversation has a card that waits for the user's click. The words never quote the card. */
export type ConversationKind = "approval";
export const CONVERSATION_WORDS: Readonly<Record<ConversationKind, string>> = { approval: "a conversation is waiting for your approval" };

/** The switch in Settings → Notifications that covers each event. */
export const SWITCH_OF: Readonly<Record<NotifyEvent["kind"], NotifySwitch>> = {
	approval: "needs", needsUser: "needs", stopped: "needs", planChange: "needs", revision: "needs", orderStopped: "needs", orderWaits: "needs", orderFolder: "needs", asks: "needs",
	ready: "ready",
	replied: "plan",
	orderMerged: "merged",
};

/** What the server's `notify` event carries: main decides whether it shows. */
export interface NotifyEvent { project: string; kind: NotifyKind | PlannerKind | ConversationKind; body: string }

/** `<project folder name>: <words>`: only Lokkit's words, never the question, the reply or the thread's title (invariant 10). */
export function plannerBody(folder: string, kind: PlannerKind | ConversationKind): string {
	return `${plain(folder)}: ${{ ...PLANNER_WORDS, ...CONVERSATION_WORDS }[kind]}`;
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
	/** M9c: the clock, in milliseconds; Date.now unless a test passes one. */
	now?(): number;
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
	// M9c: when Lokkit went to the background (the last blur, or the first event after none was seen),
	// the projects whose events notified since, and each project's return still to tell its window.
	#awaySince: number | undefined;
	readonly #changed = new Set<string>();
	readonly #pending = new Map<string, number>();

	constructor(calls: NotifyCalls) {
		this.#calls = calls;
	}

	#now(): number {
		return this.#calls.now?.() ?? Date.now();
	}

	/**
	 * One Build or planner event. Nothing while a Lokkit window is focused: the user can see it there.
	 * M9c: otherwise `project` is marked as changed while the user was away. `quiet`, its switch is off: that mark only.
	 */
	post(body: string, onClick: () => void, project?: string, quiet = false): void {
		let focused = true;
		attempt("check for a focused window", () => (focused = this.#calls.focused()));
		if (focused) return;
		if (project !== undefined) {
			this.#awaySince ??= this.#now();
			this.#changed.add(project);
		}
		if (quiet) return;
		this.#unseen += 1;
		attempt("show a notification", () => this.#calls.show(NOTIFY_TITLE, body, onClick));
		attempt("bounce the Dock icon", () => this.#calls.bounce());
		attempt("set the Dock badge", () => this.#calls.badge(this.#unseen));
	}

	/** M9c: a Lokkit window lost focus; if no other takes it, Lokkit is in the background from now. */
	blur(): void {
		this.#awaySince = this.#now();
	}

	/**
	 * A Lokkit window was focused: the badge clears. M9c: each project that changed while Lokkit was in
	 * the background gets a pending return holding the time away (the longest, if it already had one).
	 * The selected tab's project's return, if any, comes back once, in milliseconds; the others wait
	 * until their own tab is looked at in a focused window.
	 */
	focus(project?: string): number | undefined {
		if (this.#awaySince !== undefined) {
			const away = Math.max(0, this.#now() - this.#awaySince);
			for (const changed of this.#changed) this.#pending.set(changed, Math.max(away, this.#pending.get(changed) ?? 0));
			this.#changed.clear();
			this.#awaySince = undefined;
		}
		if (this.#unseen !== 0) {
			this.#unseen = 0;
			attempt("clear the Dock badge", () => this.#calls.badge(0));
		}
		if (project === undefined) return undefined;
		const away = this.#pending.get(project);
		this.#pending.delete(project);
		return away;
	}

	/** M9c: the project's window closed: its return, pending or still to come, is forgotten. */
	forget(project: string): void {
		this.#pending.delete(project);
		this.#changed.delete(project);
	}

	get unseen(): number {
		return this.#unseen;
	}
}

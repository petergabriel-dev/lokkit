// Project tabs in the one window: one tab per project, plus at most one "Open a project" tab with none.
// No Electron here: main.ts passes the view calls in, as it does for opening.ts and notify.ts, so this runs
// under plain Node. The lookup by the sender's webContents id is what keeps projects apart (invariant 10).
// Each tab's state follows its page's report (handoff §5, D1–D10); the clock is passed in, and every word is Lokkit's.
import type { Cli, ProjectInfo, TabReport } from "./policy.ts";

/** What a tab shows out of view: "Needs you" wins over working, and working over "Finished". */
export type TabState = "" | "needs" | "working" | "finished";
/** Why a closed tab is "Closed, not finished", and which note shows. */
export type NoteKind = "working" | "needs";

/** A tab's page before it reports: nothing running, waiting or unseen. */
export const QUIET: TabReport = { needs: 0, failed: 0, working: false, agents: [], welcome: false, settings: false };

/** A saved project from the server, its path in full (main expands "~"). */
export interface Recent {
	key: string;
	name: string;
	path: string;
	lastActiveAt?: string;
}

/** The server's recents for the list: their paths in full ("~" is the home folder), without a folder that is gone. */
export function fromRecent(projects: readonly { key: string; name: string; path: string; missing: boolean; lastActiveAt?: string }[], home: string): Recent[] {
	return projects.filter((p) => !p.missing).map(({ key, name, path, lastActiveAt }) => ({
		key, name, path: path === "~" || path.startsWith("~/") ? `${home}${path.slice(1)}` : path, ...(lastActiveAt !== undefined ? { lastActiveAt } : {}),
	}));
}

export interface ClosedRow { id: number; name: string; mark: "folder" | "ring"; agents: Cli[]; workingMs?: number; needs: boolean }
export interface OpenRow { id: number; name: string; mark: "folder" | "ring"; state: TabState; current: boolean }
export interface RecentRow { id?: number; key?: string; name: string; lastActiveAt?: string }
export interface TabList { closed: ClosedRow[]; open: OpenRow[]; recent: RecentRow[] }

export const tabLabel = (tab: { project: ProjectInfo | null }): string => tab.project?.name ?? "Open a project";

/** The words the strip's live region says once. */
export const ANNOUNCE = {
	closed: (name: string, kind: NoteKind) => kind === "needs" ? `${name} is closed and still needs you.` : `${name} is closed and still working.`,
	back: (name: string, state: TabState) => state === "needs" ? `${name} needs you.` : `${name} has finished.`,
};

export interface Tab<V> {
	/** From a counter that starts at 1 and is never reused: the server refuses a stopped owner for good. */
	readonly id: number;
	readonly view: V;
	/** Null for the "Open a project" tab. */
	project: ProjectInfo | null;
	/** False once closed: hidden, out of the strip, its page kept. */
	open: boolean;
	/** Its place in the strip; a tab that comes back takes the next one, at the end. While closed, its close order. */
	order: number;
	/** Its page's last report. */
	report: TabReport;
	/** Its work ended out of view with nothing needing the user; cleared when the user looks (D2). */
	finished: boolean;
	/** An agent failed out of view: Needs you until the user looks (D8). */
	unseenError: boolean;
	/** When the current working run started, for the list's time. */
	workingSince?: number;
	/** When it was closed, for Recent. */
	closedAt?: number;
	/** Came back from closed: the strip plays its return once (`takeBack`). */
	back: boolean;
}

/** The view calls tabs make; main.ts passes them in. */
export interface TabCalls<V> {
	/** A new view for the tab with this id. */
	createView(id: number): V;
	/** The id of the view's webContents, which IPC events name as their sender. */
	contentsId(view: V): number;
	/** The server ends the owner's sessions; `final` refuses that owner for good. */
	ownerClosed(id: number, final: boolean): void;
	/** The notifier forgets the project's return. */
	forget(path: string): void;
	/** The tab's page closes its Settings, unless it holds unsaved edits: then it asks. */
	closeSettings(id: number): void;
	/** Takes the view out of the window and closes its page, which outlives the view otherwise. */
	closeView(view: V): void;
}

/** Keep the Mac awake: one blocker at most, held only while it's wanted. main.ts passes Electron's in. */
export class KeepAwake {
	readonly #calls: { start(): number; stop(id: number): void };
	#held: number | undefined;

	constructor(calls: { start(): number; stop(id: number): void }) {
		this.#calls = calls;
	}

	update(wanted: boolean): void {
		if (wanted) this.#held ??= this.#calls.start();
		else if (this.#held !== undefined) {
			this.#calls.stop(this.#held);
			this.#held = undefined;
		}
	}
}

export class Tabs<V> {
	readonly #calls: TabCalls<V>;
	readonly #tabs: Tab<V>[] = [];
	#nextId = 1;
	#nextOrder = 1;
	#selected: number | undefined;
	/** The window is shown: only then is the selected tab in view. */
	#shown = true;

	constructor(calls: TabCalls<V>) {
		this.#calls = calls;
	}

	/** Every tab, open or closed. */
	all(): readonly Tab<V>[] {
		return this.#tabs;
	}

	/** Whether an agent works in any tab, open or closed. */
	working(): boolean {
		return this.#tabs.some((t) => t.report.working);
	}

	/** Its page crashed, which ended its sessions: nothing works there now, and no page is left to say so. */
	crashed(id: number): void {
		const tab = this.get(id);
		if (tab) tab.report = { ...tab.report, working: false, agents: [] };
	}

	/** The open tabs, in strip order. */
	strip(): Tab<V>[] {
		return this.#tabs.filter((t) => t.open).sort((a, b) => a.order - b.order);
	}

	get(id: number): Tab<V> | undefined {
		return this.#tabs.find((t) => t.id === id);
	}

	/** The tab whose own view sent a message; the strip's and the overlay's webContents find none. */
	bySender(contentsId: number): Tab<V> | undefined {
		return this.#tabs.find((t) => this.#calls.contentsId(t.view) === contentsId);
	}

	/** The tab that has this project, open or closed. */
	byProject(path: string): Tab<V> | undefined {
		return this.#tabs.find((t) => t.project?.path === path);
	}

	selected(): Tab<V> | undefined {
		return this.#selected === undefined ? undefined : this.get(this.#selected);
	}

	/** A new open tab at the end of the strip. With no project, the "Open a project" tab: there is at most one, so an existing one is returned. */
	add(project: ProjectInfo | null): Tab<V> {
		if (!project) {
			const empty = this.#tabs.find((t) => !t.project);
			if (empty) return this.#show(empty);
		}
		const id = this.#nextId++;
		const tab: Tab<V> = { id, view: this.#calls.createView(id), project, open: true, order: this.#nextOrder++, report: QUIET, finished: false, unseenError: false, back: false };
		this.#tabs.push(tab);
		return tab;
	}

	/** Selects the tab; a closed one comes back, at the end of the strip. Settings closes in the tab being left. */
	select(id: number): Tab<V> | undefined {
		const tab = this.get(id);
		if (!tab) return undefined;
		const left = this.selected();
		if (left && left !== tab) this.closeSettings(left);
		this.#show(tab);
		this.#selected = id;
		if (this.inView(tab)) this.#look(tab);
		return tab;
	}

	/** Closes the tab's Settings, if it is open. For a pick of the selected tab; `select` covers the one being left. */
	closeSettings(tab: Tab<V>): void {
		if (tab.report.settings) this.#calls.closeSettings(tab.id);
	}

	/** The window was shown or hidden; showing it is looking at the selected tab. */
	setShown(shown: boolean): void {
		this.#shown = shown;
		const tab = this.selected();
		if (tab && this.inView(tab)) this.#look(tab);
	}

	/** In view: selected, in a shown window, with no Settings over it. */
	inView(tab: Tab<V>): boolean {
		return this.#shown && tab.open && tab.id === this.#selected && !tab.report.settings;
	}

	/** What the tab shows: nothing in view; else "Needs you", working, "Finished", in that order. */
	state(tab: Tab<V>): TabState {
		if (this.inView(tab)) return "";
		return Tabs.#pending(tab) || (tab.finished ? "finished" : "");
	}

	/** Something running, waiting or unseen: a closed tab with it is "Closed, not finished" (else Recent, D10). */
	static #pending(tab: Tab<unknown>): "" | "needs" | "working" {
		if (tab.report.needs > 0 || tab.unseenError) return "needs";
		return tab.report.working ? "working" : "";
	}

	/**
	 * Applies a page's report. Out of view, work ending with nothing needing the user flags Finished (D2), and a failure
	 * is unseen (D8). A closed tab comes back when its last agent finishes (D7), a failure comes, or more needs the user
	 * than its last report said (D9): at the end of the strip, never selected or focused (D1). Answers the announcement.
	 */
	apply(id: number, report: TabReport, now: number): string | undefined {
		const tab = this.get(id);
		if (!tab) return undefined;
		const prev = tab.report;
		tab.report = report;
		const ended = prev.working && !report.working;
		const failed = report.failed > prev.failed;
		if (report.working) {
			if (!prev.working) tab.workingSince = now;
			tab.finished = false;
		} else tab.workingSince = undefined;
		if (!this.inView(tab)) {
			if (ended && report.needs === 0) tab.finished = true;
			if (failed) tab.unseenError = true;
		} else if (prev.settings) this.#look(tab);
		if (tab.open || !(ended || failed || report.needs > prev.needs)) return undefined;
		this.#show(tab);
		tab.back = true;
		return ANNOUNCE.back(tabLabel(tab), this.state(tab));
	}

	/**
	 * Close Tab: hidden, out of the strip, its page and agents kept, and no `owner:closed`. If it was selected, the next
	 * tab is, as for `remove`. Working or needing the user, it is "Closed, not finished": answers the note's kind and the
	 * announcement. Needing the user already, it doesn't come back for that (D3): only for something new. The "Open a
	 * project" tab has nothing to keep, so it is stopped, unless it is the only tab and would come straight back.
	 */
	close(id: number, now: number): { note?: NoteKind; announce?: string } {
		const tab = this.get(id);
		if (!tab?.open) return {};
		if (!tab.project) {
			if (this.strip().length > 1) this.stop(id);
			return {};
		}
		const strip = this.strip();
		tab.open = false;
		tab.back = false;
		tab.order = this.#nextOrder++;
		tab.closedAt = now;
		if (this.#selected === id) this.#selectNext(strip, strip.indexOf(tab));
		const note = Tabs.#pending(tab) || undefined;
		return note ? { note, announce: ANNOUNCE.closed(tabLabel(tab), note) } : {};
	}

	/** Close Other Tabs: each other open tab closes as by Close Tab, with no note; this one is selected. */
	closeOthers(id: number, now: number): void {
		if (!this.get(id)?.open) return;
		for (const other of this.strip()) if (other.id !== id) this.close(other.id, now);
		this.select(id);
	}

	/**
	 * Stop Agents and Close, or Stop in the list (D11: no confirmation): the server ends the tab's sessions for good, its
	 * return is forgotten, its page closes, and it is dropped. Saved work is kept: the server ends sessions, never Builds.
	 */
	stop(id: number): Tab<V> | undefined {
		const tab = this.get(id);
		if (!tab) return undefined;
		this.#end(tab);
		return this.remove(id);
	}

	/** Whether the tab has just come back, once: the strip plays its return once. */
	takeBack(tab: Tab<V>): boolean {
		const back = tab.back;
		tab.back = false;
		return back;
	}

	/**
	 * The list: "Closed, not finished" in close order; Open in strip order; Recent, newest first: idle closed tabs (D10)
	 * and the server's recents that are in no tab.
	 */
	list(recents: readonly Recent[], now: number): TabList {
		const mark = (tab: Tab<V>) => tab.report.working ? "ring" as const : "folder" as const;
		const closed = this.#tabs.filter((t) => !t.open).sort((a, b) => a.order - b.order);
		return {
			closed: closed.filter((t) => Tabs.#pending(t)).map((t) => ({
				id: t.id, name: tabLabel(t), mark: mark(t), agents: [...t.report.agents], needs: Tabs.#pending(t) === "needs",
				...(t.workingSince === undefined ? {} : { workingMs: Math.max(0, now - t.workingSince) }),
			})),
			open: this.strip().map((t) => ({ id: t.id, name: tabLabel(t), mark: mark(t), state: this.state(t), current: t.id === this.#selected })),
			recent: [
				...closed.filter((t) => t.project && !Tabs.#pending(t)).map((t): RecentRow => ({ id: t.id, name: tabLabel(t), lastActiveAt: new Date(t.closedAt ?? now).toISOString() })),
				...recents.filter((r) => !this.byProject(r.path)).map((r): RecentRow => ({ key: r.key, name: r.name, ...(r.lastActiveAt ? { lastActiveAt: r.lastActiveAt } : {}) })),
			].sort((a, b) => (Date.parse(b.lastActiveAt ?? "") || 0) - (Date.parse(a.lastActiveAt ?? "") || 0)),
		};
	}

	/**
	 * Drops the tab. If it was selected, the tab to its right in the strip is selected, or else the one to its left.
	 * Dropping the last open tab leaves one "Open a project" tab, selected. Answers the dropped tab. It doesn't end the
	 * tab: `stop` does that first.
	 */
	remove(id: number): Tab<V> | undefined {
		const tab = this.get(id);
		if (!tab) return undefined;
		const strip = this.strip();
		const at = strip.indexOf(tab);
		this.#tabs.splice(this.#tabs.indexOf(tab), 1);
		if (this.#selected === id) this.#selectNext(strip, at);
		return tab;
	}

	/** After the tab at `at` in `strip` leaves: the one to its right, or else its left; none left, an "Open a project" tab. */
	#selectNext(strip: Tab<V>[], at: number): void {
		const next = at < 0 ? this.strip()[0] : strip[at + 1] ?? strip[at - 1];
		if (next) this.select(next.id);
		else if (!this.strip().length) this.select(this.add(null).id);
	}

	/** Stops and drops every tab, as when the window is destroyed; ids still never come back. */
	clear(): void {
		this.#selected = undefined;
		for (const tab of this.#tabs.splice(0)) this.#end(tab);
	}

	#end(tab: Tab<V>): void {
		this.#calls.ownerClosed(tab.id, true);
		if (tab.project) this.#calls.forget(tab.project.path);
		this.#calls.closeView(tab.view);
	}

	#show(tab: Tab<V>): Tab<V> {
		if (!tab.open) {
			tab.open = true;
			tab.order = this.#nextOrder++;
			tab.closedAt = undefined;
		}
		return tab;
	}

	/** The user looks at the tab: Finished and an unseen failure clear; what needs them stays until answered (D2, D8). */
	#look(tab: Tab<V>): void {
		tab.finished = false;
		tab.unseenError = false;
	}
}

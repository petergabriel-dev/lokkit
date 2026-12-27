// Project tabs in the one window: one tab per project, plus at most one "Open a project" tab with none.
// No Electron here: main.ts passes the view calls in, as it does for opening.ts and notify.ts, so this runs
// under plain Node. The lookup by the sender's webContents id is what keeps projects apart (invariant 10).
import type { ProjectInfo } from "./policy.ts";

export interface Tab<V> {
	/** From a counter that starts at 1 and is never reused: the server refuses a stopped owner for good. */
	readonly id: number;
	readonly view: V;
	/** Null for the "Open a project" tab. */
	project: ProjectInfo | null;
	/** False once closed: hidden, out of the strip, its page kept. */
	open: boolean;
	/** Its place in the strip; a tab that comes back takes the next one, at the end. */
	order: number;
}

/** The view calls tabs make; main.ts passes them in. */
export interface TabCalls<V> {
	/** A new view for the tab with this id. */
	createView(id: number): V;
	/** The id of the view's webContents, which IPC events name as their sender. */
	contentsId(view: V): number;
}

export class Tabs<V> {
	readonly #calls: TabCalls<V>;
	readonly #tabs: Tab<V>[] = [];
	#nextId = 1;
	#nextOrder = 1;
	#selected: number | undefined;

	constructor(calls: TabCalls<V>) {
		this.#calls = calls;
	}

	/** Every tab, open or closed. */
	all(): readonly Tab<V>[] {
		return this.#tabs;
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
		const tab: Tab<V> = { id, view: this.#calls.createView(id), project, open: true, order: this.#nextOrder++ };
		this.#tabs.push(tab);
		return tab;
	}

	/** Selects the tab; a closed one comes back, at the end of the strip. */
	select(id: number): Tab<V> | undefined {
		const tab = this.get(id);
		if (!tab) return undefined;
		this.#show(tab);
		this.#selected = id;
		return tab;
	}

	/**
	 * Drops the tab. If it was selected, the tab to its right in the strip is selected, or else the one to its left.
	 * Dropping the last open tab leaves one "Open a project" tab, selected. Answers the dropped tab; main ends its view.
	 */
	remove(id: number): Tab<V> | undefined {
		const tab = this.get(id);
		if (!tab) return undefined;
		const strip = this.strip();
		const at = strip.indexOf(tab);
		this.#tabs.splice(this.#tabs.indexOf(tab), 1);
		if (this.#selected !== id) return tab;
		this.#selected = undefined;
		const next = at < 0 ? this.strip()[0] : strip[at + 1] ?? strip[at - 1];
		if (next) this.select(next.id);
		else if (!this.strip().length) this.select(this.add(null).id);
		return tab;
	}

	/** Drops every tab, as when the window closes; ids still never come back. Answers them; main ends their views. */
	clear(): Tab<V>[] {
		this.#selected = undefined;
		return this.#tabs.splice(0);
	}

	#show(tab: Tab<V>): Tab<V> {
		if (!tab.open) {
			tab.open = true;
			tab.order = this.#nextOrder++;
		}
		return tab;
	}
}

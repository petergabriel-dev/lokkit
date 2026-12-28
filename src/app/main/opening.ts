// How a tab gets its project: picked in the folder dialog, chosen from the open screen's list, dropped
// on it, or the top folder of an open project's repository. All of them end in one `openChecked`, which keeps one tab per project. No Electron
// here: main.ts passes the tabs, the dialogs and the server's requests in, so this runs under plain Node.
import { basename } from "node:path";
import { checkProject, parseDroppedPath, parseProjectKey, REFUSED, relinkConfirmation, type Confirmation, type OpenProjectResult, type ProjectInfo, type ProjectRefusal } from "./policy.ts";
import type { Orphan, RecentProject } from "./store.ts";

/** The open screen's list, as `project:recent` answers it. `error`: why it couldn't be read. */
export interface RecentProjects {
	projects: RecentProject[];
	/** The key of the last project, when it's listed. */
	selected?: string;
	error?: string;
}

/** What opening needs of a tab: which project it shows. */
export interface OpeningTab {
	project: ProjectInfo | null;
}

/** The Electron calls opening makes; main.ts passes them in. */
export interface OpeningCalls<W extends OpeningTab> {
	/** Every tab, open or closed. */
	tabs(): Iterable<W>;
	/** Whether the tab is gone: dropped, or its window destroyed. */
	gone(tab: W): boolean;
	/** Selects the tab; a closed one comes back to the strip. */
	focus(tab: W): void;
	/** Shows the project in this tab. */
	bind(tab: W, project: ProjectInfo): void;
	/** A new selected tab on the project. */
	create(project: ProjectInfo): void;
	/** Drops the "Open a project" tab once its project opened in the tab that already had it. */
	remove(tab: W): void;
	/** The folder dialog; undefined when the user cancels. */
	pickFolder(tab: W, title: string): Promise<string | undefined>;
	/** A native dialog on the window; true only for its confirm button. */
	confirm(tab: W, confirmation: Confirmation): Promise<boolean>;
	/** A request to the server process. */
	request(method: string, params?: unknown): Promise<unknown>;
}

const refusal = (): OpenProjectResult => ({ status: "error", error: REFUSED });
const refusedFolder = ({ name, reason, message }: ProjectRefusal): OpenProjectResult => ({ status: "error", error: message, refused: { name, reason } });
const infoOf = (path: string): ProjectInfo => ({ path, name: basename(path) });
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class Opening<W extends OpeningTab> {
	readonly #calls: OpeningCalls<W>;

	constructor(calls: OpeningCalls<W>) {
		this.#calls = calls;
	}

	/**
	 * The project to open the first tab on: the last one, if its folder still passes checkProject. Otherwise
	 * undefined: the open screen then shows it selected, with its reason once the user tries it. Never throws.
	 */
	async last(): Promise<ProjectInfo | undefined> {
		try {
			const last = await this.#calls.request("last:get") as { ok: true; path?: string } | { ok: false; error: string };
			if (!last.ok) throw new Error(last.error);
			const checked = last.path === undefined ? undefined : checkProject(last.path);
			return checked?.ok ? infoOf(checked.path) : undefined;
		} catch (error) {
			console.error(`lokkit: couldn't find the last project: ${errorText(error)}`);
			return undefined;
		}
	}

	/** Saves the project as the last one: it came into a tab, or its tab was shown. Nothing waits for it. */
	async remember(project: ProjectInfo): Promise<void> {
		try {
			const saved = await this.#calls.request("last:set", { path: project.path }) as { ok: true } | { ok: false; error: string };
			if (!saved.ok) throw new Error(saved.error);
		} catch (error) {
			console.error(`lokkit: couldn't save the last project: ${errorText(error)}`);
		}
	}

	/** `project:open`: the folder dialog. The one way that also works from a tab with a project. */
	async pick(tab: W): Promise<OpenProjectResult> {
		const path = await this.#calls.pickFolder(tab, "Open Project");
		return path === undefined ? { status: "canceled" } : this.#openChecked(tab, path);
	}

	/** `project:recent`: the saved projects, for the open screen and the Project select in Settings, where the tab's own project is the selected one. */
	async recent(tab: W, payload: unknown): Promise<RecentProjects> {
		if (payload !== undefined) return { projects: [], error: REFUSED };
		const listed = await (tab.project ? this.#calls.request("recent:list", { project: tab.project.path }) : this.#calls.request("recent:list")) as ({ ok: true } & RecentProjects) | { ok: false; error: string };
		if (!listed.ok) return { projects: [], error: listed.error };
		return { projects: listed.projects, ...(listed.selected !== undefined ? { selected: listed.selected } : {}) };
	}

	/** `project:open-recent`: `{ key }`. The page names a saved project; the server knows its path. */
	async openRecent(tab: W, payload: unknown): Promise<OpenProjectResult> {
		const key = parseProjectKey(payload);
		if (tab.project || key === null) return refusal();
		const found = await this.#calls.request("recent:path", { key }) as { ok: true; path: string } | { ok: false; error: string };
		return found.ok ? this.#openChecked(tab, found.path) : { status: "error", error: found.error };
	}

	/** The saved projects, for main's own list and menus: never through `project:recent`, which stays a page's. */
	async saved(): Promise<RecentProject[]> {
		const listed = await this.#calls.request("recent:list") as ({ ok: true } & RecentProjects) | { ok: false; error: string };
		return listed.ok ? listed.projects : [];
	}

	/**
	 * A saved project by its `{ key }`, from main's list or File → Open Recent, with `tab` selected. Its page didn't ask, so
	 * it never takes the project: the project opens in a new tab, or its tab is selected; asked from the "Open a project"
	 * tab, that tab goes.
	 */
	async openSaved(tab: W, payload: unknown): Promise<OpenProjectResult> {
		const key = parseProjectKey(payload);
		if (key === null) return refusal();
		const found = await this.#calls.request("recent:path", { key }) as { ok: true; path: string } | { ok: false; error: string };
		return found.ok ? this.#openChecked(tab, found.path, false) : { status: "error", error: found.error };
	}

	/** `project:open-dropped`: `{ path }`, read from the dropped file by the preload, never by the page. */
	async openDropped(tab: W, payload: unknown): Promise<OpenProjectResult> {
		const path = parseDroppedPath(payload);
		if (tab.project || path === null) return refusal();
		return path === "" ? { status: "error", error: "Drop a folder from Finder." } : this.#openChecked(tab, path);
	}

	/** `project:open-top`: no payload. The top folder of the repository this tab's project is inside; only the server and this know its path. */
	async openTop(tab: W, payload: unknown): Promise<OpenProjectResult> {
		if (!tab.project || payload !== undefined) return refusal();
		const found = await this.#calls.request("project:top", { project: tab.project.path }) as { ok: true; path: string } | { ok: false; error: string };
		return found.ok ? this.#openChecked(tab, found.path) : { status: "error", error: found.error };
	}

	/**
	 * `project:locate`: `{ key }` of a saved project whose folder is gone. The user picks where it is now and
	 * confirms, its state moves there, and then it opens: in that order the tab's first state is complete.
	 */
	async locate(tab: W, payload: unknown): Promise<OpenProjectResult> {
		const key = parseProjectKey(payload);
		if (tab.project || key === null) return refusal();
		const listed = await this.orphans();
		if (!listed.ok) return { status: "error", error: listed.error };
		const orphan = listed.orphans.find((o) => o.key === key);
		if (!orphan) return { status: "error", error: "That project's folder isn't missing any more, or Lokkit no longer has it saved." };
		const path = await this.#calls.pickFolder(tab, "Locate Folder");
		if (path === undefined || this.#calls.gone(tab)) return { status: "canceled" };
		const checked = checkProject(path);
		if (!checked.ok) return refusedFolder(checked);
		const moved = await this.relink(tab, orphan, infoOf(checked.path));
		if (moved === "canceled") return { status: "canceled" };
		return moved.ok ? this.#openChecked(tab, checked.path) : { status: "error", error: moved.error };
	}

	/** Saved projects whose folder no longer exists. */
	async orphans(): Promise<{ ok: true; orphans: Orphan[] } | { ok: false; error: string }> {
		try {
			return await this.#calls.request("relink:list") as { ok: true; orphans: Orphan[] } | { ok: false; error: string };
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
	}

	/**
	 * Moves an orphan's saved state into `project`, once the user confirms in a native dialog (invariant 10).
	 * Locate Folder… and File → Re-link Moved Project… share it.
	 */
	async relink(tab: W, orphan: Orphan, project: ProjectInfo): Promise<{ ok: true } | { ok: false; error: string } | "canceled"> {
		const before = tab.project?.path;
		if (!await this.#calls.confirm(tab, relinkConfirmation(orphan.path, project.name, orphan.builds))) return "canceled";
		if (this.#calls.gone(tab) || tab.project?.path !== before) return "canceled";
		try {
			return await this.#calls.request("relink:apply", { key: orphan.key, project: project.path }) as { ok: true } | { ok: false; error: string };
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
	}

	/**
	 * Checks the folder, then opens it: here, or where it already is, or in a new tab when this one has a project.
	 * `here` false: never here, since the tab's page didn't ask; a new tab instead.
	 */
	#openChecked(tab: W, path: string, here = true): OpenProjectResult {
		if (this.#calls.gone(tab)) return { status: "canceled" };
		const checked = checkProject(path);
		if (!checked.ok) return refusedFolder(checked);
		const project = infoOf(checked.path);
		// One tab per project: select the tab that already has it, open or closed. Asked from the "Open a project" tab, that tab goes.
		const existing = [...this.#calls.tabs()].find((w) => w.project?.path === project.path);
		if (existing === tab) return { status: "opened", project };
		if (existing) {
			this.#calls.focus(existing);
			if (!tab.project) this.#calls.remove(tab);
			return { status: "elsewhere" };
		}
		if (tab.project || !here) {
			this.#calls.create(project);
			if (!tab.project) this.#calls.remove(tab);
			return { status: "elsewhere" };
		}
		this.#calls.bind(tab, project);
		return { status: "opened", project };
	}
}

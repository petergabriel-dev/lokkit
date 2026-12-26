// How a window gets its project: picked in the folder dialog, chosen from the open screen's list, dropped
// on it, or the top folder of an open project's repository. All of them end in one `openChecked`, which keeps one window per project. No Electron
// here: main.ts passes the windows, the dialogs and the server's requests in, so this runs under plain Node.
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

/** What opening needs of a window: which project it shows. */
export interface OpeningWindow {
	project: ProjectInfo | null;
}

/** The Electron calls opening makes; main.ts passes them in. */
export interface OpeningCalls<W extends OpeningWindow> {
	windows(): Iterable<W>;
	/** Whether the window has been closed. */
	closed(window: W): boolean;
	focus(window: W): void;
	/** Shows the project in this window. */
	bind(window: W, project: ProjectInfo): void;
	/** A new window on the project. */
	create(project: ProjectInfo): void;
	/** The folder dialog; undefined when the user cancels. */
	pickFolder(window: W, title: string): Promise<string | undefined>;
	/** A native dialog on the window; true only for its confirm button. */
	confirm(window: W, confirmation: Confirmation): Promise<boolean>;
	/** A request to the server process. */
	request(method: string, params?: unknown): Promise<unknown>;
}

const refusal = (): OpenProjectResult => ({ status: "error", error: REFUSED });
const refusedFolder = ({ name, reason, message }: ProjectRefusal): OpenProjectResult => ({ status: "error", error: message, refused: { name, reason } });
const infoOf = (path: string): ProjectInfo => ({ path, name: basename(path) });
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class Opening<W extends OpeningWindow> {
	readonly #calls: OpeningCalls<W>;

	constructor(calls: OpeningCalls<W>) {
		this.#calls = calls;
	}

	/**
	 * The project to open the first window on: the last one, if its folder still passes checkProject. Otherwise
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

	/** Saves the project as the last one: it came into a window, or its window was focused. Nothing waits for it. */
	async remember(project: ProjectInfo): Promise<void> {
		try {
			const saved = await this.#calls.request("last:set", { path: project.path }) as { ok: true } | { ok: false; error: string };
			if (!saved.ok) throw new Error(saved.error);
		} catch (error) {
			console.error(`lokkit: couldn't save the last project: ${errorText(error)}`);
		}
	}

	/** `project:open`: the folder dialog. The one way that also works from a window with a project. */
	async pick(window: W): Promise<OpenProjectResult> {
		const path = await this.#calls.pickFolder(window, "Open Project");
		return path === undefined ? { status: "canceled" } : this.#openChecked(window, path);
	}

	/** `project:recent`: the saved projects, for a window with none open. */
	async recent(window: W, payload: unknown): Promise<RecentProjects> {
		if (window.project || payload !== undefined) return { projects: [], error: REFUSED };
		const listed = await this.#calls.request("recent:list") as ({ ok: true } & RecentProjects) | { ok: false; error: string };
		if (!listed.ok) return { projects: [], error: listed.error };
		return { projects: listed.projects, ...(listed.selected !== undefined ? { selected: listed.selected } : {}) };
	}

	/** `project:open-recent`: `{ key }`. The page names a saved project; the server knows its path. */
	async openRecent(window: W, payload: unknown): Promise<OpenProjectResult> {
		const key = parseProjectKey(payload);
		if (window.project || key === null) return refusal();
		const found = await this.#calls.request("recent:path", { key }) as { ok: true; path: string } | { ok: false; error: string };
		return found.ok ? this.#openChecked(window, found.path) : { status: "error", error: found.error };
	}

	/** `project:open-dropped`: `{ path }`, read from the dropped file by the preload, never by the page. */
	async openDropped(window: W, payload: unknown): Promise<OpenProjectResult> {
		const path = parseDroppedPath(payload);
		if (window.project || path === null) return refusal();
		return path === "" ? { status: "error", error: "Drop a folder from Finder." } : this.#openChecked(window, path);
	}

	/** `project:open-top`: no payload. The top folder of the repository this window's project is inside; only the server and this know its path. */
	async openTop(window: W, payload: unknown): Promise<OpenProjectResult> {
		if (!window.project || payload !== undefined) return refusal();
		const found = await this.#calls.request("project:top", { project: window.project.path }) as { ok: true; path: string } | { ok: false; error: string };
		return found.ok ? this.#openChecked(window, found.path) : { status: "error", error: found.error };
	}

	/**
	 * `project:locate`: `{ key }` of a saved project whose folder is gone. The user picks where it is now and
	 * confirms, its state moves there, and then it opens: in that order the window's first state is complete.
	 */
	async locate(window: W, payload: unknown): Promise<OpenProjectResult> {
		const key = parseProjectKey(payload);
		if (window.project || key === null) return refusal();
		const listed = await this.orphans();
		if (!listed.ok) return { status: "error", error: listed.error };
		const orphan = listed.orphans.find((o) => o.key === key);
		if (!orphan) return { status: "error", error: "That project's folder isn't missing any more, or Lokkit no longer has it saved." };
		const path = await this.#calls.pickFolder(window, "Locate Folder");
		if (path === undefined || this.#calls.closed(window)) return { status: "canceled" };
		const checked = checkProject(path);
		if (!checked.ok) return refusedFolder(checked);
		const moved = await this.relink(window, orphan, infoOf(checked.path));
		if (moved === "canceled") return { status: "canceled" };
		return moved.ok ? this.#openChecked(window, checked.path) : { status: "error", error: moved.error };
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
	async relink(window: W, orphan: Orphan, project: ProjectInfo): Promise<{ ok: true } | { ok: false; error: string } | "canceled"> {
		const before = window.project?.path;
		if (!await this.#calls.confirm(window, relinkConfirmation(orphan.path, project.name, orphan.builds))) return "canceled";
		if (this.#calls.closed(window) || window.project?.path !== before) return "canceled";
		try {
			return await this.#calls.request("relink:apply", { key: orphan.key, project: project.path }) as { ok: true } | { ok: false; error: string };
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
	}

	/** Checks the folder, then opens it: here, or where it already is, or in a new window when this one has a project. */
	#openChecked(window: W, path: string): OpenProjectResult {
		if (this.#calls.closed(window)) return { status: "canceled" };
		const checked = checkProject(path);
		if (!checked.ok) return refusedFolder(checked);
		const project = infoOf(checked.path);
		// One window per project: focus the window that already has it.
		const existing = [...this.#calls.windows()].find((w) => w.project?.path === project.path);
		if (existing === window) return { status: "opened", project };
		if (existing) {
			this.#calls.focus(existing);
			return { status: "elsewhere" };
		}
		if (window.project) {
			this.#calls.create(project);
			return { status: "elsewhere" };
		}
		this.#calls.bind(window, project);
		return { status: "opened", project };
	}
}

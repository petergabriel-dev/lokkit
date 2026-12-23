// How a window gets its project: picked in the folder dialog, chosen from the open screen's list, or
// dropped on it. All three end in one `openChecked`, which keeps one window per project. No Electron
// here: main.ts passes the windows, the dialogs and the server's requests in, so this runs under plain Node.
import { basename } from "node:path";
import { checkProject, parseDroppedPath, parseProjectKey, REFUSED, type OpenProjectResult, type ProjectInfo } from "./policy.ts";
import type { RecentProject } from "./store.ts";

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
	/** A request to the server process. */
	request(method: string, params?: unknown): Promise<unknown>;
}

const refusal = (): OpenProjectResult => ({ status: "error", error: REFUSED });

export class Opening<W extends OpeningWindow> {
	readonly #calls: OpeningCalls<W>;

	constructor(calls: OpeningCalls<W>) {
		this.#calls = calls;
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

	/** Checks the folder, then opens it: here, or where it already is, or in a new window when this one has a project. */
	#openChecked(window: W, path: string): OpenProjectResult {
		if (this.#calls.closed(window)) return { status: "canceled" };
		const checked = checkProject(path);
		if (!checked.ok) return { status: "error", error: checked.message, refused: { name: checked.name, reason: checked.reason } };
		const project: ProjectInfo = { path: checked.path, name: basename(checked.path) };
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

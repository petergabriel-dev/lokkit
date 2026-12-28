// M11c: the user's personal snippets, one plain UTF-8 Markdown file each: `<data root>/snippets/<name>.md`,
// the file's stem its name. Plain Node: no Electron, no child process. Markdown is inert text here: it's
// never parsed, run or rendered. Only the server process writes it, one change at a time (#serial); an
// external editor shares no lock, so every change compares the revision the window last read and refuses
// a stale one, and a rename never takes an existing file's name. Overwrites go through a temp file and a
// rename, creation through a hard link (exclusive), and a delete moves the file into `.deleted`.
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const SNIPPET_LIMITS = { name: 64, body: 64 * 1024, files: 1000 } as const;
/** Where a deleted snippet's file goes, inside the snippets folder. */
export const DELETED_FOLDER = ".deleted";
const EXT = ".md";
/** More than a row of Settings' list shows. */
const START_CHARS = 200;

export interface SnippetMeta {
	name: string;
	/** The file's content hash: a change outside Lokkit changes it. */
	revision: string;
	/** The body's size in UTF-8 bytes. */
	size: number;
	/** How its text starts, on one line: Settings' list shows it. */
	start: string;
}
/** A file in the folder Lokkit didn't load, and why, in Lokkit's words. */
export interface SnippetSkip {
	file: string;
	reason: string;
}
export interface SnippetList {
	folder: string;
	snippets: SnippetMeta[];
	skipped: SnippetSkip[];
}
/** `conflict`: changed or deleted since the window read it. `canceled`: the user chose Cancel (a delete's dialog). */
export type SnippetFailure = { ok: false; error: string; conflict?: true; canceled?: true };
export type SnippetRead = { ok: true; name: string; revision: string; text: string } | SnippetFailure;
export type SnippetSaved = { ok: true; name: string; revision: string } | SnippetFailure;
export type SnippetRemoved = { ok: true } | SnippetFailure;

const NAME = /^[\p{L}\p{N} ._-]+$/u;

/** A snippet name Lokkit accepts, as given (NFC), or why not. */
export function checkName(value: unknown): { ok: true; name: string } | { ok: false; error: string } {
	if (typeof value !== "string") return { ok: false, error: "A snippet's name must be text." };
	const name = value.normalize("NFC");
	if (name.trim() === "") return { ok: false, error: "Give the snippet a name." };
	if (name !== name.trim()) return { ok: false, error: "A snippet's name can't start or end with a space." };
	if ([...name].length > SNIPPET_LIMITS.name) return { ok: false, error: `A snippet's name can be at most ${SNIPPET_LIMITS.name} characters.` };
	if (!NAME.test(name)) return { ok: false, error: "A snippet's name can use letters, numbers, spaces, dots, dashes and underscores." };
	if (name.startsWith(".")) return { ok: false, error: "A snippet's name can't start with a dot." };
	return { ok: true, name };
}

/** A snippet body Lokkit accepts, or why not: text, not blank, well-formed, at most 64 KB in UTF-8. */
export function checkBody(value: unknown): { ok: true; text: string } | { ok: false; error: string } {
	if (typeof value !== "string") return { ok: false, error: "A snippet's text must be text." };
	if (value.trim() === "") return { ok: false, error: "A snippet needs some text." };
	if (value.toWellFormed() !== value || value.includes("\u0000")) return { ok: false, error: "A snippet's text must be plain text." };
	if (Buffer.byteLength(value, "utf8") > SNIPPET_LIMITS.body) return { ok: false, error: "A snippet can be at most 64 KB." };
	return { ok: true, text: value };
}

const revisionOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex").slice(0, 32);
const fold = (name: string) => name.normalize("NFC").toLocaleLowerCase("en-US");
const code = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;
const decoder = new TextDecoder("utf-8", { fatal: true });

/** A file's body and revision, read without following a link; or why it can't be a snippet. */
async function readFile(path: string): Promise<{ ok: true; text: string; revision: string; size: number } | { ok: false; reason: string; missing?: true }> {
	let handle;
	try {
		handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	} catch (error) {
		if (code(error) === "ENOENT") return { ok: false, reason: "It's gone.", missing: true };
		if (code(error) === "ELOOP") return { ok: false, reason: "It's a link." };
		return { ok: false, reason: "Lokkit can't open it." };
	}
	try {
		const info = await handle.stat();
		if (!info.isFile()) return { ok: false, reason: "It isn't a file." };
		if (info.size > SNIPPET_LIMITS.body) return { ok: false, reason: "It's over 64 KB." };
		const bytes = Buffer.alloc(SNIPPET_LIMITS.body + 1);
		let size = 0;
		for (;;) {
			const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
			if (bytesRead === 0) break;
			size += bytesRead;
			if (size > SNIPPET_LIMITS.body) return { ok: false, reason: "It's over 64 KB." };
		}
		const body = bytes.subarray(0, size);
		let text: string;
		try {
			text = decoder.decode(body);
		} catch {
			return { ok: false, reason: "It isn't UTF-8 text." };
		}
		if (text.trim() === "") return { ok: false, reason: "It's empty." };
		if (text.includes("\u0000")) return { ok: false, reason: "It isn't plain text." };
		return { ok: true, text, revision: revisionOf(body), size };
	} finally {
		await handle.close();
	}
}

export class Snippets {
	readonly folder: string;
	#serial: Promise<unknown> = Promise.resolve();

	/** `folder` is `<resolved data root>/snippets`. */
	constructor(folder: string) {
		this.folder = folder;
	}

	/** Every snippet's name, revision, size and start, by name; and the files Lokkit didn't load, with why. */
	async list(): Promise<SnippetList> {
		const out: SnippetList = { folder: this.folder, snippets: [], skipped: [] };
		const ready = await this.#ready();
		if (!ready.ok) return { ...out, skipped: [{ file: "", reason: ready.error }] };
		const entries = (await readdir(this.folder, { withFileTypes: true })).map((e) => e.name).sort((a, b) => a.localeCompare(b, "en-US"));
		const seen = new Map<string, string>();
		for (const file of entries) {
			// Also leaves out Lokkit's own `.deleted` and temp files, and .DS_Store.
			if (!file.endsWith(EXT)) continue;
			// L4: named, never opened.
			if (file.startsWith(".")) {
				out.skipped.push({ file, reason: "Its name starts with a dot." });
				continue;
			}
			const stem = file.slice(0, -EXT.length);
			const named = checkName(stem);
			if (!named.ok) {
				out.skipped.push({ file, reason: "Its name has characters Lokkit doesn't use." });
				continue;
			}
			const other = seen.get(fold(named.name));
			if (other !== undefined) {
				out.skipped.push({ file, reason: `${other} has the same name in another case.` });
				continue;
			}
			if (out.snippets.length >= SNIPPET_LIMITS.files) {
				out.skipped.push({ file, reason: "Lokkit lists at most 1,000 snippets." });
				continue;
			}
			const read = await readFile(join(this.folder, file));
			if (!read.ok) {
				out.skipped.push({ file, reason: read.reason });
				continue;
			}
			seen.set(fold(named.name), named.name);
			out.snippets.push({ name: named.name, revision: read.revision, size: read.size, start: read.text.trimStart().slice(0, START_CHARS).replace(/\s+/g, " ").trimEnd() });
		}
		out.snippets.sort((a, b) => a.name.localeCompare(b.name, "en-US", { sensitivity: "base" }));
		return out;
	}

	/** One snippet's text, read fresh, with its revision. */
	async read(name: unknown): Promise<SnippetRead> {
		const named = checkName(name);
		if (!named.ok) return { ok: false, error: named.error };
		const ready = await this.#ready();
		if (!ready.ok) return ready;
		const read = await readFile(this.#path(named.name));
		if (!read.ok) return read.missing ? { ok: false, error: `${named.name} was deleted.`, conflict: true } : { ok: false, error: `Lokkit can't load ${named.name}: ${read.reason}` };
		return { ok: true, name: named.name, revision: read.revision, text: read.text };
	}

	/** A new snippet; refused if any snippet has that name, in any case. */
	create(name: unknown, text: unknown): Promise<SnippetSaved> {
		return this.#queue(async () => {
			const named = checkName(name);
			if (!named.ok) return { ok: false, error: named.error };
			const body = checkBody(text);
			if (!body.ok) return { ok: false, error: body.error };
			const ready = await this.#ready();
			if (!ready.ok) return ready;
			const taken = await this.#taken(named.name);
			if (taken) return { ok: false, error: `A snippet named ${taken} already exists.` };
			return this.#place(named.name, body.text);
		});
	}

	/**
	 * Saves a snippet's text, and renames it when `newName` differs, if it's still at `revision`.
	 * A rename never takes an existing snippet's name; the old file goes to `.deleted`.
	 */
	save(name: unknown, revision: unknown, text: unknown, newName?: unknown): Promise<SnippetSaved> {
		return this.#queue(async () => {
			const named = checkName(name);
			if (!named.ok) return { ok: false, error: named.error };
			const target = newName === undefined ? named : checkName(newName);
			if (!target.ok) return { ok: false, error: target.error };
			const body = checkBody(text);
			if (!body.ok) return { ok: false, error: body.error };
			if (typeof revision !== "string" || revision === "") return { ok: false, error: "Open the snippet again before saving." };
			const ready = await this.#ready();
			if (!ready.ok) return ready;
			const current = await this.#current(named.name, revision);
			if (!current.ok) return current;
			if (target.name === named.name) {
				// Same name: a temp file, then a rename over it, so a failed write leaves the old text whole.
				const temp = await this.#temp(body.text);
				try {
					const again = await this.#current(named.name, revision);
					if (!again.ok) return again;
					await rename(temp, this.#path(named.name));
				} finally {
					await unlink(temp).catch(() => {});
				}
				const read = await readFile(this.#path(named.name));
				return read.ok ? { ok: true, name: named.name, revision: read.revision } : { ok: false, error: `Lokkit saved ${named.name} but can't read it back: ${read.reason}` };
			}
			// A new name: refused if another snippet has it in any case (the same file, renamed in case, is fine).
			const taken = await this.#taken(target.name);
			if (taken && fold(taken) !== fold(named.name)) return { ok: false, error: `A snippet named ${taken} already exists.` };
			const kept = await this.#keep(named.name);
			if (!kept.ok) return kept;
			// The new name couldn't be made, refused or thrown (a full disk): the old file comes back.
			const restore = () => rename(kept.path, this.#path(named.name)).catch(() => {});
			try {
				const placed = await this.#place(target.name, body.text);
				if (!placed.ok) await restore();
				return placed;
			} catch (error) {
				await restore();
				throw error;
			}
		});
	}

	/** Moves a snippet's file into `.deleted`, if it's still at `revision`. */
	remove(name: unknown, revision: unknown): Promise<SnippetRemoved> {
		return this.#queue(async () => {
			const named = checkName(name);
			if (!named.ok) return { ok: false, error: named.error };
			if (typeof revision !== "string" || revision === "") return { ok: false, error: "Open the snippet again before deleting it." };
			const ready = await this.#ready();
			if (!ready.ok) return ready;
			const current = await this.#current(named.name, revision);
			if (!current.ok) return current;
			const kept = await this.#keep(named.name);
			return kept.ok ? { ok: true } : kept;
		});
	}

	#path(name: string): string {
		return join(this.folder, `${name}${EXT}`);
	}

	/** One change at a time, in order; a failed one doesn't stop the next. */
	#queue<T>(work: () => Promise<T>): Promise<T> {
		const next = this.#serial.then(work, work);
		this.#serial = next.catch(() => {});
		return next.catch((error: unknown) => ({ ok: false, error: `Lokkit couldn't change the snippets: ${code(error) ?? (error instanceof Error ? error.message : "error")}.` }) as T);
	}

	/** The folder, made 0700 if missing; refused if it's a link or not a folder. */
	async #ready(): Promise<{ ok: true } | SnippetFailure> {
		await mkdir(this.folder, { recursive: true, mode: 0o700 });
		const info = await lstat(this.folder);
		if (info.isSymbolicLink() || !info.isDirectory()) return { ok: false, error: "The snippets folder isn't a folder Lokkit can use." };
		return { ok: true };
	}

	/** The name of the snippet that already has `name`, in any case, if one does. */
	async #taken(name: string): Promise<string | undefined> {
		const want = fold(name);
		for (const file of await readdir(this.folder)) {
			if (file.startsWith(".") || !file.endsWith(EXT)) continue;
			const stem = file.slice(0, -EXT.length);
			if (fold(stem) === want) return stem.normalize("NFC");
		}
		return undefined;
	}

	/** The snippet as the window last read it: refused when it changed or went since. */
	async #current(name: string, revision: string): Promise<{ ok: true } | SnippetFailure> {
		const read = await readFile(this.#path(name));
		if (!read.ok) return read.missing ? { ok: false, error: `${name} was deleted outside Lokkit.`, conflict: true } : { ok: false, error: `Lokkit can't change ${name}: ${read.reason}` };
		if (read.revision !== revision) return { ok: false, error: `${name} changed outside Lokkit.`, conflict: true };
		return { ok: true };
	}

	/** The text in a new private temp file in the folder (a dot name, so the list skips it). */
	async #temp(text: string): Promise<string> {
		const temp = join(this.folder, `.snippet-${randomBytes(6).toString("hex")}.tmp`);
		await writeFile(temp, text, { flag: "wx", mode: 0o600 });
		return temp;
	}

	/** A new file at `name`, whole or not at all, never over an existing one: a temp file, then a hard link. */
	async #place(name: string, text: string): Promise<SnippetSaved> {
		const temp = await this.#temp(text);
		try {
			await link(temp, this.#path(name));
		} catch (error) {
			if (code(error) === "EEXIST") return { ok: false, error: `A snippet named ${name} already exists.` };
			throw error;
		} finally {
			await unlink(temp).catch(() => {});
		}
		const read = await readFile(this.#path(name));
		return read.ok ? { ok: true, name, revision: read.revision } : { ok: false, error: `Lokkit saved ${name} but can't read it back: ${read.reason}` };
	}

	/** Moves a snippet's file into `.deleted` (0700) under a name no other file there has. */
	async #keep(name: string): Promise<{ ok: true; path: string } | SnippetFailure> {
		const folder = join(this.folder, DELETED_FOLDER);
		await mkdir(folder, { recursive: true, mode: 0o700 });
		const info = await lstat(folder);
		if (info.isSymbolicLink() || !info.isDirectory()) return { ok: false, error: "The snippets folder's .deleted folder isn't a folder Lokkit can use." };
		const stamp = new Date().toISOString().replace(/[:.]/g, "-");
		const path = join(folder, `${name} ${stamp} ${randomBytes(3).toString("hex")}${EXT}`);
		await rename(this.#path(name), path);
		return { ok: true, path };
	}
}

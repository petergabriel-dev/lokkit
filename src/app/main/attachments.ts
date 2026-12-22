// M11a (ADR-0033): what the user attached to a message. The window sends paths only; this file
// decides what each one is (stat, then the bytes' own header), reads the images Claude gets inline,
// writes Lokkit's fixed note for the agent, saves a pasted image, and filters the @ list.
// Plain Node: no Electron, no child process, no network. The file list itself comes from git.ts.
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { ATTACHMENT_LIMITS, IMAGE_EXTENSIONS, imageInfo, type Attachment, type ChatEvent, type Cli, type FileHit, type ImageType, type SaveImageResult } from "./policy.ts";

/**
 * The most images one message carries inline to Claude. Set it to 0 and every image goes as a path
 * only, which is the fallback if an installed `claude` refuses image blocks (live check §25).
 */
export const INLINE_IMAGES: number = ATTACHMENT_LIMITS.inlineImages;

/** An image Claude gets inline: its sniffed type and its bytes in base64. */
export interface InlineImage {
	path: string;
	type: ImageType;
	data: string;
}

/** A message's attachments as checked at send: the list for the event and the log, the images to inline, and the note for the agent. */
export interface Checked {
	attachments: Attachment[];
	images: InlineImage[];
	note: string;
}

export const ATTACH_REFUSED = "Lokkit can attach only files and folders on this Mac, or images.";
export const SAVE_FAILED = "Lokkit couldn't save that image.";
/** The @ list's answer for a folder git doesn't know. */
export const NOT_A_REPOSITORY = "This folder isn't a git repository, so Lokkit can't list its files. Drop or attach a file instead.";
export const LIST_FAILED = "Lokkit couldn't list this folder's files.";
/** How long a folder's file list is kept before git is asked again. */
export const FILE_LIST_MS = 5000;

/** Enough of a file to tell what it is; a JPEG's size can sit further in, and is read only when the image is inlined. */
const HEADER_BYTES = 64;

/**
 * Each path once, in order: a folder by stat, an image by its own header, else a file; `missing`
 * when it can't be found. For Claude only, the images within every limit are read to go inline, in
 * order; an image over a limit, or one that can't be read, goes as its path alone. Never throws.
 */
export async function checkAttachments(paths: readonly string[], cli: Cli): Promise<Checked> {
	const attachments: Attachment[] = [];
	const images: InlineImage[] = [];
	let inlineBytes = 0;
	for (const path of new Set(paths)) {
		// O_NONBLOCK: a named pipe put where a file was must not hold the send.
		const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK).catch((error: NodeJS.ErrnoException) => error.code ?? "EIO");
		if (typeof handle === "string") {
			// Not there, or there but not Lokkit's to open: the agent may still be able to, so only ENOENT-like codes are missing.
			if (handle === "ENOENT" || handle === "ENOTDIR" || handle === "ELOOP" || handle === "ENAMETOOLONG") attachments.push({ kind: "file", path, missing: true });
			else attachments.push({ kind: "file", path });
			continue;
		}
		try {
			const info = await handle.stat();
			if (info.isDirectory()) { attachments.push({ kind: "folder", path }); continue; }
			if (!info.isFile()) { attachments.push({ kind: "file", path }); continue; }
			const header = Buffer.alloc(Math.min(HEADER_BYTES, info.size));
			const { bytesRead } = await handle.read(header, 0, header.length, 0);
			const sniffed = imageInfo(header.subarray(0, bytesRead));
			if (!sniffed) { attachments.push({ kind: "file", path }); continue; }
			attachments.push({ kind: "image", path });
			if (cli !== "claude" || images.length >= INLINE_IMAGES || info.size > ATTACHMENT_LIMITS.imageBytes || inlineBytes + info.size > ATTACHMENT_LIMITS.inlineBytes) continue;
			// At most the size just read from this same handle, so a file that grows meanwhile can't grow the read.
			const bytes = Buffer.alloc(info.size);
			const whole = await handle.read(bytes, 0, bytes.length, 0);
			const image = imageInfo(bytes.subarray(0, whole.bytesRead));
			const side = ATTACHMENT_LIMITS.imageSide;
			if (whole.bytesRead !== info.size || !image || image.type !== sniffed.type || image.width < 1 || image.height < 1 || image.width > side || image.height > side) continue;
			inlineBytes += info.size;
			images.push({ path, type: image.type, data: bytes.toString("base64") });
		} catch {
			// Read failed part-way: it is there, so it goes as a path. An image already listed stays an image.
			if (attachments.at(-1)?.path !== path) attachments.push({ kind: "file", path });
		} finally {
			await handle.close().catch(() => {});
		}
	}
	return { attachments, images, note: attachmentNote(attachments, images) };
}

/**
 * What rides with a message to a driver. `attachments` go on the user's row; `note` is Lokkit's
 * block naming them, sent after the user's text; `images` go inline where the agent takes them
 * (Claude), and are left out where it doesn't (Codex).
 */
export interface SendExtras {
	attachments: readonly Attachment[];
	note: string;
	images: readonly { type: ImageType; data: string }[];
	/** M11b T4: what the agent gets in place of the user's text, which stays their row and the record. */
	prompt?: string;
	/** L19: Lokkit's own fixed message, not the user's: it withdraws an open question and never answers it. */
	fixed?: true;
}

/**
 * What the agent gets for a message: the handoff if any, the user's text, then Lokkit's note, a
 * blank line between. Without extras it is exactly what it was before M11a.
 */
export function sentText(handoff: string | undefined, text: string, extras?: SendExtras): string {
	if (!extras) return handoff === undefined ? text : `${handoff}\n\n${text}`;
	return [handoff, extras.prompt ?? text, extras.note].filter((part) => part !== undefined && part !== "").join("\n\n");
}

/** The user's row for a message: their own text, and what they attached. */
export function userEvent(id: string, text: string, extras?: SendExtras): ChatEvent {
	return { type: "user", id, text, ...(extras?.attachments.length ? { attachments: [...extras.attachments] } : {}) };
}

/** Lokkit's fixed block for the agent, after the user's own text: what was attached and where it is. "" for none. */
export function attachmentNote(attachments: readonly Attachment[], inlined: readonly { path: string }[]): string {
	if (!attachments.length) return "";
	const sent = new Set(inlined.map((image) => image.path));
	const lines = attachments.map((a) => {
		const state = a.missing ? " (missing when sent)" : a.kind !== "image" ? "" : sent.has(a.path) ? " (included in this message)" : " (not included: open the file to see it)";
		return `- ${a.kind}: ${a.path}${state}`;
	});
	return ["Attached by the user in Lokkit:", ...lines].join("\n");
}

/**
 * Saves a pasted image as `<root>/<projectKey>/<uuid><.ext>` and answers its path. Only bytes that
 * are a PNG, JPEG, GIF or WebP by their own header, at most 10 MiB; a new file (`wx`), mode 0600,
 * in folders of mode 0700 that are real folders, not links. Never throws.
 */
export async function saveImage(root: string, projectKey: string, bytes: Uint8Array): Promise<SaveImageResult> {
	const image = bytes.byteLength > 0 && bytes.byteLength <= ATTACHMENT_LIMITS.savedBytes ? imageInfo(bytes) : null;
	if (!image || !/^[0-9a-f]{32}$/.test(projectKey)) return { ok: false, error: ATTACH_REFUSED };
	try {
		const dir = join(root, projectKey);
		await mkdir(dir, { recursive: true, mode: 0o700 });
		// ponytail: only the two folders Lokkit makes are checked; ~/Library/Caches itself is the user's own.
		for (const folder of [root, dir]) {
			if (!(await lstat(folder)).isDirectory()) return { ok: false, error: SAVE_FAILED };
			await chmod(folder, 0o700);
		}
		const path = join(dir, `${randomUUID()}${IMAGE_EXTENSIONS[image.type]}`);
		await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
		return { ok: true, path };
	} catch {
		return { ok: false, error: SAVE_FAILED };
	}
}

/**
 * The @ list: `list` is a folder's files as git names them, relative, "/"-separated. Answers at most
 * 50 files and folders whose path holds `query`, any letter case: those whose own name holds it
 * first, then shorter paths, then by name. Folders are the files' parents and end in "/". `more`
 * when more matched than are shown, or the list itself was cut.
 */
export function searchFiles(list: readonly string[], query: string): { hits: FileHit[]; more: boolean } {
	const needle = query.toLowerCase();
	const folders = new Set<string>();
	for (const file of list) {
		for (let at = file.lastIndexOf("/"); at > 0; at = file.lastIndexOf("/", at - 1)) {
			const folder = file.slice(0, at + 1);
			if (folders.has(folder)) break;
			folders.add(folder);
		}
	}
	const found: { path: string; kind: FileHit["kind"]; named: boolean }[] = [];
	const take = (path: string, kind: FileHit["kind"]) => {
		const lower = path.toLowerCase();
		if (!lower.includes(needle)) return;
		const end = kind === "folder" ? lower.length - 1 : lower.length;
		found.push({ path, kind, named: lower.slice(lower.lastIndexOf("/", end - 1) + 1, end).includes(needle) });
	};
	for (const folder of folders) take(folder, "folder");
	for (const file of list) take(file, "file");
	found.sort((a, b) => Number(b.named) - Number(a.named) || a.path.length - b.path.length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
	return {
		hits: found.slice(0, ATTACHMENT_LIMITS.hits).map(({ path, kind }) => ({ path, kind })),
		more: found.length > ATTACHMENT_LIMITS.hits || list.length >= ATTACHMENT_LIMITS.files,
	};
}

/** A path's last part, for a pill's label or a conversation's name: "a.png" from "/x/a.png", "/" from "/". */
export function fileName(path: string): string {
	return path.slice(path.lastIndexOf(sep) + 1) || path;
}

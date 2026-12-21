// M11a (ADR-0033): the Composer's attachments before Send, as pure helpers. The window names paths
// only; the server decides at send what each one is. The kind here is a hint for the pill's words.
import type { AttachmentKind, SaveImageResult } from "../main/policy.ts";

/** One pill in the Composer: what the user attached, by its path on this Mac. */
export interface DraftAttachment {
	kind: AttachmentKind;
	path: string;
	name: string;
}

/** A dropped or pasted item: its file, and whether the drop named a folder. */
export interface DroppedItem {
	file: File;
	directory: boolean;
}

/** What the window asks of the Electron process for attachments; `window.lokkit` is one. */
export interface AttachIo {
	pathFor(file: File): string;
	saveImage(bytes: Uint8Array): Promise<SaveImageResult>;
}

export const MAX_ATTACHMENTS = 20;
export const ATTACH_ONLY = "Lokkit can attach only files and folders on this Mac, or images.";
export const TOO_MANY = "That's more than 20 attachments.";
/** The image types a pasted image without a path may be, as Lokkit saves them. */
export const IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** A path's last part: "a.png" from "/x/a.png". */
export function baseName(path: string): string {
	const trimmed = path.length > 1 ? path.replace(/\/+$/, "") : path;
	return trimmed.slice(trimmed.lastIndexOf("/") + 1) || trimmed;
}

export function draftOf(path: string, kind: AttachmentKind): DraftAttachment {
	return { kind, path, name: baseName(path) };
}

/** A dropped item's kind, from what the drop says: a folder, an image by its type, else a file. */
export function kindHint(type: string, directory: boolean): AttachmentKind {
	return directory ? "folder" : IMAGE_TYPES.includes(type) ? "image" : "file";
}

/** `more` added after `list`, each path once, at most 20 in all: the rest are left out, and said so. */
export function addAttachments(list: readonly DraftAttachment[], more: readonly DraftAttachment[]): { list: DraftAttachment[]; error?: string } {
	const next = [...list];
	let over = false;
	for (const item of more) {
		if (next.some((a) => a.path === item.path)) continue;
		if (next.length >= MAX_ATTACHMENTS) {
			over = true;
			continue;
		}
		next.push(item);
	}
	return over ? { list: next, error: TOO_MANY } : { list: next };
}

/** A pill's words: its kind, then its name. */
export function pillLabel(item: Pick<DraftAttachment, "kind" | "name">): string {
	return `${item.kind} · ${item.name}`;
}

/** What the window's status region says after a change: "2 attached". */
export function attachedLine(count: number): string {
	return `${count} attached`;
}

/**
 * Dropped or pasted items as pills: a file with a path on this Mac by its path; an image without one
 * (a screenshot on the clipboard, an image from a browser) saved by Lokkit first; anything else
 * refused with one line. Never throws.
 */
export async function collectFiles(items: readonly DroppedItem[], io: AttachIo): Promise<{ added: DraftAttachment[]; error?: string }> {
	const added: DraftAttachment[] = [];
	let error: string | undefined;
	for (const { file, directory } of items) {
		let path = "";
		try {
			path = io.pathFor(file);
		} catch {
			path = "";
		}
		if (path) {
			added.push(draftOf(path, kindHint(file.type, directory)));
			continue;
		}
		if (directory || !IMAGE_TYPES.includes(file.type)) {
			error ??= ATTACH_ONLY;
			continue;
		}
		try {
			const saved = await io.saveImage(new Uint8Array(await file.arrayBuffer()));
			if (saved.ok) added.push(draftOf(saved.path, "image"));
			else error ??= saved.error;
		} catch {
			error ??= ATTACH_ONLY;
		}
	}
	return error === undefined ? { added } : { added, error };
}

/** A DataTransfer's files, read while its event runs: the browser empties it afterwards. */
export function droppedItems(data: DataTransfer | null): DroppedItem[] {
	if (!data) return [];
	const items: DroppedItem[] = [];
	for (const item of Array.from(data.items)) {
		if (item.kind !== "file") continue;
		const file = item.getAsFile();
		if (file) items.push({ file, directory: item.webkitGetAsEntry?.()?.isDirectory ?? false });
	}
	return items;
}

/** The text a message sends: white space alone with attachments is no text, which the server takes only then. */
export function messageText(text: string, attached: number): string {
	return attached > 0 && text.trim() === "" ? "" : text;
}

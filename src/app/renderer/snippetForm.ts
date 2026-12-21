// M11c T7: the SnippetsDialog's checks and words, pure so `npm test` covers them (SnippetsDialog.md "Copy").
// The server checks everything again (main/snippets.ts); these only say what's wrong before a request.
import type { DraftPart } from "./draft.ts";

export const SNIPPET_NAME_MAX = 64;
export const SNIPPET_TEXT_MAX = 64 * 1024;
const NAME = /^[\p{L}\p{N} ._-]+$/u;

export const SNIPPETS_EMPTY = "No snippets yet. Save one from a message with Save as Snippet…, or choose New Snippet…";
export const SNIPPET_HELP = "Insert it from / in any message. Names use letters, numbers, spaces, dots, dashes and underscores.";
export const changedOutside = (name: string) => `${name} changed outside Lokkit since you opened it.`;
export const deletedOutside = (name: string) => `${name} was deleted outside Lokkit.`;
export const discardQuestion = (name: string) => `Discard your changes to ${name}?`;

/** The name as Lokkit saves it: NFC, without spaces at its ends. */
export const cleanName = (value: string): string => value.normalize("NFC").trim();

/** Why a typed name can't be saved, or undefined. Spaces at the ends are dropped, not refused. */
export function nameError(value: string): string | undefined {
	const name = cleanName(value);
	if (name === "") return "Enter a name.";
	if ([...name].length > SNIPPET_NAME_MAX) return "A name is at most 64 characters.";
	if (!NAME.test(name) || name.startsWith(".")) return "Use letters, numbers, spaces, dots, dashes and underscores, not starting with a dot.";
	return undefined;
}

/** Why a typed text can't be saved, or undefined. */
export function textError(value: string): string | undefined {
	if (value.trim() === "") return "Enter some text.";
	if (new TextEncoder().encode(value).length > SNIPPET_TEXT_MAX) return "That's more than 64 KB.";
	return undefined;
}

/**
 * The first free name for Save a Copy: "<name> copy", then "<name> copy 2" and so on, cut to fit 64
 * characters. `taken` holds the names in use; case doesn't make a name free.
 */
export function copyName(name: string, taken: Iterable<string>): string {
	const used = new Set([...taken].map((n) => n.normalize("NFC").toLocaleLowerCase("en-US")));
	for (let n = 1; ; n++) {
		const suffix = n === 1 ? " copy" : ` copy ${n}`;
		const base = [...name].slice(0, SNIPPET_NAME_MAX - suffix.length).join("").trimEnd();
		const candidate = `${base}${suffix}`;
		if (!used.has(candidate.toLocaleLowerCase("en-US"))) return candidate;
	}
}

/** Save as Snippet's text: the selected part of the draft, or all of it when nothing is selected, without pills. */
export function snippetSource(draft: readonly DraftPart[]): string {
	return draft.map((part) => (part.type === "text" ? part.text : "")).join("");
}

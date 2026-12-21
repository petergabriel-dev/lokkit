// M11b (Chat.md "Composer: the field with inline pills"): the Composer's draft as ordered parts:
// the user's text, skill pills and Lokkit object pills. Pure: the field edits it, Send turns it into
// one message, the server checks that message again.
import type { MessagePart, ObjectSnapshot } from "../main/policy.ts";
import type { SkillHit } from "../main/skills.ts";
import { triggerAt, type TextTrigger } from "./attach.ts";

export type DraftPart = { type: "text"; text: string } | { type: "skill"; skill: SkillHit } | { type: "object"; snapshot: ObjectSnapshot };
export type Draft = readonly DraftPart[];

export const EMPTY_DRAFT: Draft = [];

/** A draft of plain text. */
export function textDraft(text: string): Draft {
	return text === "" ? EMPTY_DRAFT : [{ type: "text", text }];
}

/** The draft with neighbouring text parts joined and empty ones dropped: the one way to write it. */
export function normalDraft(draft: Draft): DraftPart[] {
	const out: DraftPart[] = [];
	for (const part of draft) {
		if (part.type !== "text") out.push(part);
		else if (part.text === "") continue;
		else if (out.at(-1)?.type === "text") out[out.length - 1] = { type: "text", text: (out.at(-1) as { text: string }).text + part.text };
		else out.push(part);
	}
	return out;
}

/** Whether the draft has a skill or an object in it. */
export const hasRefs = (draft: Draft): boolean => draft.some((part) => part.type !== "text");

/** The draft's text alone, as it reads without its pills. */
export const draftPlain = (draft: Draft): string => draft.map((part) => (part.type === "text" ? part.text : "")).join("");

/**
 * What Send carries: text alone as `text`, as before M11b; with a skill or object, the ordered parts
 * (the server takes text alone only as `text`, so one message has one way to be written).
 */
export function draftMessage(draft: Draft): { text: string } | { parts: MessagePart[] } {
	const parts = normalDraft(draft);
	if (!hasRefs(parts)) return { text: draftPlain(parts) };
	return {
		parts: parts.map((part): MessagePart => (part.type === "text" ? part : part.type === "skill" ? { type: "skill", id: part.skill.id } : { type: "object", ...part.snapshot })),
	};
}

/** The UTF-8 bytes the server counts against 64 KiB: the text, and each object's summary. */
export function draftBytes(draft: Draft): number {
	const encoder = new TextEncoder();
	return draft.reduce((sum, part) => sum + (part.type === "text" ? encoder.encode(part.text).length : part.type === "object" ? encoder.encode(part.snapshot.summary).length : 0), 0);
}

/** Whether there is something to send without attachments: text that isn't only white space, or a pill. */
export const draftHasContent = (draft: Draft): boolean => hasRefs(draft) || draftPlain(draft).trim() !== "";

/** The draft as plain text for the clipboard: a skill as `/<name>`, an object as `@<kind> <name>`. Pasting it back makes no pill. */
export function draftClipboard(draft: Draft): string {
	return draft.map((part) => (part.type === "text" ? part.text : part.type === "skill" ? `/${part.skill.name}` : `@${part.snapshot.kind} ${part.snapshot.name}`)).join("");
}

// ── M11b T5: editing the draft (positions: a text character is one UTF-16 unit, a pill is one) ──

const units = (part: DraftPart): number => (part.type === "text" ? part.text.length : 1);
export const draftLength = (draft: Draft): number => draft.reduce((sum, part) => sum + units(part), 0);

/** The draft before and after `at`. A position inside a text part splits it; a pill is never split. */
function splitAt(draft: Draft, at: number): [DraftPart[], DraftPart[]] {
	const before: DraftPart[] = [];
	const after: DraftPart[] = [];
	let pos = 0;
	for (const part of draft) {
		const size = units(part);
		if (pos + size <= at) before.push(part);
		else if (pos >= at) after.push(part);
		else if (part.type === "text") {
			before.push({ type: "text", text: part.text.slice(0, at - pos) });
			after.push({ type: "text", text: part.text.slice(at - pos) });
		}
		pos += size;
	}
	return [before, after];
}

const clamp = (draft: Draft, at: number) => Math.max(0, Math.min(at, draftLength(draft)));

export interface Edit {
	draft: DraftPart[];
	caret: number;
}

/** `[start, end)` replaced by `insert`, the caret after it. Pills in the range go whole. */
export function replaceRange(draft: Draft, start: number, end: number, insert: Draft): Edit {
	const [a, b] = [clamp(draft, Math.min(start, end)), clamp(draft, Math.max(start, end))];
	const [before] = splitAt(draft, a);
	const [, after] = splitAt(draft, b);
	return { draft: normalDraft([...before, ...insert, ...after]), caret: a + draftLength(insert) };
}

/** Typed or pasted text: always text, never a pill, whatever it says. */
export const insertText = (draft: Draft, start: number, end: number, text: string): Edit => replaceRange(draft, start, end, textDraft(text));

/** The run of text the caret is in: from the last pill (or the start) to the next one, with the run's start. */
function runAround(draft: Draft, caret: number): { text: string; start: number } {
	let pos = 0;
	let start = 0;
	let text = "";
	for (const part of draft) {
		const size = units(part);
		if (part.type !== "text") {
			if (pos >= caret) break;
			start = pos + 1;
			text = "";
		} else {
			text += part.text;
		}
		pos += size;
	}
	return { text, start };
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Backspace: the selection, or the one pill or the one character (a whole emoji) before the caret. */
export function deleteBackward(draft: Draft, start: number, end: number): Edit {
	if (start !== end) return replaceRange(draft, start, end, EMPTY_DRAFT);
	if (start <= 0) return { draft: normalDraft(draft), caret: 0 };
	const { text, start: run } = runAround(draft, start);
	const local = start - run;
	if (local === 0) return replaceRange(draft, start - 1, start, EMPTY_DRAFT);
	const last = [...graphemes.segment(text.slice(0, local))].at(-1)!.segment;
	return replaceRange(draft, start - last.length, start, EMPTY_DRAFT);
}

/** Delete: the selection, or the one pill or the one character after the caret. */
export function deleteForward(draft: Draft, start: number, end: number): Edit {
	if (start !== end) return replaceRange(draft, start, end, EMPTY_DRAFT);
	if (start >= draftLength(draft)) return { draft: normalDraft(draft), caret: start };
	const { text, start: run } = runAround(draft, start);
	const local = start - run;
	if (local >= text.length) return replaceRange(draft, start, start + 1, EMPTY_DRAFT);
	const next = graphemes.segment(text.slice(local))[Symbol.iterator]().next().value!.segment;
	return { draft: replaceRange(draft, start, start + next.length, EMPTY_DRAFT).draft, caret: start };
}

/** An open trigger in the draft: its text trigger at draft positions, and `end`, where a pick's replacement stops. */
export interface DraftTrigger extends TextTrigger {
	end: number;
}

/**
 * The trigger the caret ends, or null: none while an IME is composing. A plain @ or / token runs on
 * past the caret to the next white space, so a pick replaces all of it; a scoped or quoted one ends
 * at the caret.
 */
export function triggerIn(draft: Draft, caret: number, composing = false): DraftTrigger | null {
	if (composing) return null;
	const { text, start } = runAround(draft, caret);
	const found = triggerAt(text, caret - start);
	if (!found) return null;
	const rest = found.scope || found.quoted ? 0 : (/[\s]/.exec(text.slice(caret - start))?.index ?? text.length - (caret - start));
	return { ...found, start: start + found.start, end: caret + rest };
}

/** The unit right after `at`: a space is reused by a pick, never doubled. */
function spaceAt(draft: Draft, at: number): boolean {
	const [, after] = splitAt(draft, at);
	const next = after.find((part) => units(part) > 0);
	return next?.type === "text" && /^[ \t\n]/.test(next.text);
}

/** A skill or object picked: the token becomes the pill and one space; the caret goes after both. Repeats stay. */
export function pickPill(draft: Draft, trigger: DraftTrigger, pill: Exclude<DraftPart, { type: "text" }>): Edit {
	const spaced = spaceAt(draft, trigger.end);
	const edit = replaceRange(draft, trigger.start, trigger.end, spaced ? [pill] : [pill, { type: "text", text: " " }]);
	return { draft: edit.draft, caret: edit.caret + (spaced ? 1 : 0) };
}

/** A file or folder picked: the token becomes `@<path>` (quoted with white space) and one space, as M11a's insertMention. */
export function pickPath(draft: Draft, trigger: DraftTrigger, path: string): Edit {
	const token = /\s/.test(path) ? `@"${path}"` : `@${path}`;
	const spaced = spaceAt(draft, trigger.end);
	const edit = insertText(draft, trigger.start, trigger.end, spaced ? token : `${token} `);
	return { draft: edit.draft, caret: edit.caret + (spaced ? 1 : 0) };
}

/** An action picked: only its token goes; the rest of the draft stays as it was. */
export const consumeToken = (draft: Draft, trigger: DraftTrigger): Edit => replaceRange(draft, trigger.start, trigger.end, EMPTY_DRAFT);

// ── Undo: the field is drawn from the draft, so Lokkit keeps its own history ──

export interface EditState {
	draft: Draft;
	caret: number;
}
export type EditKind = "type" | "delete" | "other";
export interface History {
	past: EditState[];
	future: EditState[];
	/** The last recorded edit's kind and where its caret ended, so one run of typing undoes at once. */
	last?: { kind: EditKind; caret: number };
}
export const EMPTY_HISTORY: History = { past: [], future: [] };
const MAX_HISTORY = 200;

/** Records `before` ahead of an edit that leaves the caret at `after`. Typing (or deleting) on from where the last one stopped joins it. */
export function record(history: History, before: EditState, kind: EditKind, after: number): History {
	const joins = kind !== "other" && history.last?.kind === kind && history.last.caret === before.caret && history.past.length > 0;
	return { past: joins ? history.past : [...history.past, before].slice(-MAX_HISTORY), future: [], last: { kind, caret: after } };
}

/** Undo: the state before the last edit, or null; `current` goes on the redo list. */
export function undo(history: History, current: EditState): { history: History; state: EditState } | null {
	const state = history.past.at(-1);
	if (!state) return null;
	return { history: { past: history.past.slice(0, -1), future: [...history.future, current] }, state };
}

export function redo(history: History, current: EditState): { history: History; state: EditState } | null {
	const state = history.future.at(-1);
	if (!state) return null;
	return { history: { past: [...history.past, current], future: history.future.slice(0, -1) }, state };
}

// M11b (Chat.md "Composer: the field with inline pills"): the Composer's draft as ordered parts:
// the user's text, skill pills and Lokkit object pills. Pure: the field edits it, Send turns it into
// one message, the server checks that message again.
import type { MessagePart, ObjectSnapshot } from "../main/policy.ts";
import type { SkillHit } from "../main/skills.ts";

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

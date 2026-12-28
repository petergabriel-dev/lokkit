// M11a (ADR-0033): the Composer's attachments before Send, as pure helpers. The window names paths
// only; the server decides at send what each one is. The kind here is a hint for the pill's words.
import type { AttachmentKind, FileHit, FileSearchResult, ObjectKind, SaveImageResult } from "../main/policy.ts";
import type { CommandInfo } from "../main/commands.ts";
import type { SkillHit, SkillSource } from "../main/skills.ts";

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

/** L17: a drop that carries a web link, known while it's still over the page, when only its types can be read. */
export const LINK_DROPPED = "Lokkit can't attach a link. Paste it into the message instead.";
export const isLinkDrop = (types: Iterable<string>): boolean => Array.from(types).includes("text/uri-list");

/** The text a message sends: white space alone with attachments is no text, which the server takes only then. */
export function messageText(text: string, attached: number): string {
	return attached > 0 && text.trim() === "" ? "" : text;
}

// ── M11a: the @ list (Chat.md "MentionList: the @ list") ──

/** The longest @ query searched: the server's limit. */
export const MAX_MENTION_QUERY = 256;
export const NO_FILES = "No files match.";
export const MORE_FILES = "More files match. Keep typing.";
export const filesMatch = (n: number) => (n === 0 ? NO_FILES : `${n} ${n === 1 ? "file matches" : "files match"}`);

/**
 * The @ token the caret ends: an @ at the start of the text or after white space, then no white
 * space up to the caret. `start` is the @'s index, `query` what follows it. Null otherwise, so an
 * email address is never a mention.
 */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
	const before = text.slice(0, caret);
	const start = before.lastIndexOf("@");
	if (start === -1 || (start > 0 && !/\s/.test(before[start - 1]!))) return null;
	const query = before.slice(start + 1);
	if (/\s/.test(query) || query.length > MAX_MENTION_QUERY) return null;
	return { start, query };
}

/**
 * The text with the token at `start` (to its end, past the caret) replaced by `@<path>` and a
 * space, or `@"<path>"` when the path has white space; a folder's path already ends in "/". The
 * caret goes after the space. A space already there is used, never doubled.
 */
export function insertMention(text: string, start: number, hit: FileHit): { text: string; caret: number } {
	const rest = text.slice(start);
	const end = start + (/\s/.exec(rest)?.index ?? rest.length);
	const token = /\s/.test(hit.path) ? `@"${hit.path}"` : `@${hit.path}`;
	const after = text.slice(end);
	const next = `${text.slice(0, start)}${token}${after.startsWith(" ") ? "" : " "}${after}`;
	return { text: next, caret: start + token.length + 1 };
}

// ── M11b T5: the @ and / triggers (Chat.md "MentionList: grouped @ and / lists") ──

export type TriggerKind = "@" | "/";
export type MentionScope = "plan" | "thread" | "build";

/** An open trigger in one run of text: where its @ or / is, what follows it, and an @'s narrowing. */
export interface TextTrigger {
	trigger: TriggerKind;
	start: number;
	query: string;
	/** `@plan `, `@conversation ` (or `@thread `, L14) or `@build ` then the query: only that group. */
	scope?: MentionScope;
	/** `@"` then a path with white space, not yet closed. */
	quoted?: true;
}

/** A skill's, snippet's or command's name as typed after /: any letter or number, no white space, no second slash, so a path like /usr/bin is never one. */
const SKILL_QUERY = /^[\p{L}\p{N}._:-]*$/u;
const SCOPED = /^(plan|thread|conversation|build) ([^\t\n\r]*)$/;

/**
 * The trigger the caret ends, in one run of text (a pill ends a run, as white space does): an @ or /
 * at the run's start or after white space. A / takes a skill name; an @ takes a path, a quoted path
 * (white space allowed until its closing quote), or `plan `, `conversation `, `thread ` or `build ` and a query.
 * Never across a line, never in a URL or an email address. Null otherwise.
 */
export function triggerAt(text: string, caret: number): TextTrigger | null {
	const before = text.slice(0, caret);
	const floor = Math.max(0, before.length - MAX_MENTION_QUERY - 8);
	for (let i = before.length - 1; i >= floor; i--) {
		const c = before[i]!;
		if (c === "\n" || c === "\r") return null;
		if ((c !== "@" && c !== "/") || (i > 0 && !/\s/.test(before[i - 1]!))) continue;
		const query = before.slice(i + 1);
		if (query.length > MAX_MENTION_QUERY) return null;
		if (c === "/") return SKILL_QUERY.test(query) ? { trigger: "/", start: i, query } : null;
		const scoped = SCOPED.exec(query);
		if (scoped) return { trigger: "@", start: i, query: scoped[2]!, scope: scoped[1] === "conversation" ? "thread" : scoped[1] as MentionScope };
		if (query.startsWith("\"")) return query.includes("\"", 1) || /[\t]/.test(query) ? null : { trigger: "@", start: i, query: query.slice(1), quoted: true };
		return /\s/.test(query) ? null : { trigger: "@", start: i, query };
	}
	return null;
}

// ── M11b T7: the grouped @ and / lists (Chat.md "MentionList: grouped @ and / lists") ──

export const NOTHING_MATCHES = "Nothing matches.";
export const NO_SKILLS = "No skills or actions match.";
export const MORE_MATCH = "More match. Keep typing.";
/** The most options a group shows; past it, the more line. */
export const MAX_GROUP = 50;
/** With only / typed, the most each group shows: all four groups fit the pane, so Actions stays in view. */
export const firstFew = (windowHeight: number): number => (windowHeight < 760 ? 2 : 3);
/** A group's options as the list shows them, and its heading, which says when some are held back. */
export const shownHits = (group: MentionGroup, few?: number): readonly MentionHit[] => (few === undefined ? group.hits : group.hits.slice(0, few));
export const groupHeading = (group: MentionGroup, few?: number): string =>
	(few !== undefined && group.hits.length > few ? `${group.label} · ${few} of ${group.total ?? group.hits.length}` : group.label);
export const atMatches = (n: number) => (n === 1 ? "1 match" : `${n} matches`);
export const slashMatches = (n: number) => `${n} skills and actions`;

/** The words of an object pill's kind and of a skill's source (Chat.md "M11b … Copy"). */
export const OBJECT_WORDS: Record<ObjectKind, string> = { plan: "plan", thread: "conversation", build: "Build" };
export const SOURCE_WORDS: Record<SkillSource, string> = { lokkit: "Lokkit", personal: "personal", project: "project" };

/** Lokkit's actions in a `/` list, in this order; the last four open Settings. */
export type ComposerActionId = "attach" | "plans" | "defaults" | "setup" | "connections" | "snippet";
export const ACTION_LABELS: Record<ComposerActionId, string> = {
	attach: "Attach Files…", plans: "Show Plans and Notes", defaults: "Defaults…", setup: "Build Setup Command…", connections: "Connections…", snippet: "Save as Snippet…",
};
const ACTION_ORDER: readonly ComposerActionId[] = ["attach", "plans", "defaults", "setup", "connections", "snippet"];
/** An action the owner can run here: it opens existing UI, and sends nothing to the agent. */
export interface ComposerAction {
	id: ComposerActionId;
	run(): void;
}

/** A plan, conversation or Build the window knows, for the @ list; picking it asks the server for its snapshot. */
export interface ObjectItem {
	kind: ObjectKind;
	id: string;
	name: string;
	status: string;
}

/** One option: an opaque id, what it shows (a label, a muted detail) and what it reads as. */
export type MentionHit = { id: string; label: string; detail: string; name: string } & (
	| { type: "path"; path: string; mono: true }
	| { type: "object"; kind: ObjectKind; objectId: string }
	| { type: "skill"; skill: SkillHit }
	| { type: "action"; action: ComposerActionId }
	// M11c: one of the user's snippets, by name and the revision listed; one of the agent's own commands, in Lokkit's words.
	| { type: "snippet"; snippet: SnippetItem }
	| { type: "command"; command: CommandInfo }
);
export interface MentionGroup {
	label: string;
	hits: MentionHit[];
	/** Shown under the group's heading: the not-a-repository line, under Files; M11c: a group's own state. */
	note?: string;
	/** M11c: why a group has no options yet: still loading, failed, or (Commands) the agent is busy. */
	status?: "loading" | "error" | "idle-only";
	/** How many match in all, when MAX_GROUP cut the hits. */
	total?: number;
}
export interface MentionGroups {
	groups: MentionGroup[];
	more: boolean;
}

const has = (text: string, query: string) => text.toLocaleLowerCase().includes(query.toLocaleLowerCase());
const OBJECT_GROUPS: readonly [ObjectKind, string][] = [["plan", "Plans"], ["thread", "Conversations"], ["build", "Builds"]];

function capped(label: string, hits: MentionHit[]): [MentionGroup, boolean] {
	const cut = hits.length > MAX_GROUP;
	return [{ label, hits: hits.slice(0, MAX_GROUP), ...(cut ? { total: hits.length } : {}) }, cut];
}

/**
 * The @ list: Files and Folders from the search (or the not-a-repository line under Files, the others
 * still listed), then Plans, Conversations and Builds by name. `@plan `, `@conversation ` (or `@thread `) and `@build `
 * narrow to their group. Empty groups are left out.
 */
export function atGroups(query: string, scope: MentionScope | undefined, found: FileSearchResult | undefined, objects: readonly ObjectItem[]): MentionGroups {
	const groups: MentionGroup[] = [];
	let more = false;
	if (!scope && found) {
		if (!found.ok) groups.push({ label: "Files", hits: [], note: found.error });
		else {
			for (const [kind, label] of [["file", "Files"], ["folder", "Folders"]] as const) {
				const hits = found.hits.filter((hit) => hit.kind === kind).map((hit): MentionHit => ({ id: `${kind}:${hit.path}`, label: hit.path, detail: kind, name: `${hit.path}, ${kind}`, type: "path", path: hit.path, mono: true }));
				if (hits.length) groups.push({ label, hits });
			}
			more ||= found.more;
		}
	}
	for (const [kind, label] of OBJECT_GROUPS) {
		if (scope && scope !== kind) continue;
		const hits = objects.filter((item) => item.kind === kind && has(item.name, query))
			.map((item): MentionHit => ({ id: `${kind}:${item.id}`, label: item.name, detail: item.status, name: [item.name, OBJECT_WORDS[kind], item.status].filter(Boolean).join(", "), type: "object", kind, objectId: item.id }));
		const [group, cut] = capped(label, hits);
		if (group.hits.length) groups.push(group);
		more ||= cut;
	}
	return { groups, more };
}

// ── M11c: snippets and the agent's commands in the / list (Chat.md "M11c … MentionList") ──

/** A snippet as the list shows it: its name, and the revision a pick must still find. */
export interface SnippetItem {
	name: string;
	revision: string;
}
/** A group's answer: its items, or still loading, or failed. Each group loads on its own. */
export type GroupState<T> = readonly T[] | "loading" | "error";
export const NO_SLASH = "No snippets, commands, skills or actions match.";
export const GROUP_LOADING = "Loading…";
export const SNIPPETS_FAILED = "Couldn't list snippets.";
export const commandsLabel = (agent: string) => `${agent} commands`;
export const commandsFailed = (agent: string) => `Couldn't list ${agent}'s commands.`;
export const commandsIdleOnly = (agent: string) => `Commands run when ${agent} is idle.`;
export const sharedLine = (n: number, name: string, hidden = false) => `${n} items are named ${name}. ${hidden ? "Keep typing to see them all." : "Choose one with ↑ or ↓."}`;
export const snippetGone = (name: string) => `${name} was deleted or changed. Open the list again.`;
export const SNIPPET_TOO_LONG = "That snippet would make this message longer than 64 KB.";
export const inserted = (name: string) => `Inserted ${name}.`;
/** How a command ended (L7): said once, when its run ends; picking one says nothing about how it went. */
export const commandEnded = (name: string, state: "done" | "failed" | "stopped") => (state === "done" ? `Ran /${name}.` : `/${name} ${state}.`);
export const needsConfirming = (name: string) => `/${name} needs your confirmation.`;

/** What the / list shows besides skills and actions; a group left out isn't offered here. */
export interface SlashExtras {
	snippets?: GroupState<SnippetItem>;
	/** The live session's agent's commands; "idle-only" while it works. Left out with no session. */
	commands?: { agent: string; state: GroupState<CommandInfo> | "idle-only" };
}

/** The name an option is known by, to find two that share it: a snippet's, a command's, a skill's, an action's. */
export function hitName(hit: MentionHit): string {
	switch (hit.type) {
		case "snippet": return hit.snippet.name;
		case "command": return hit.command.name;
		case "skill": return hit.skill.name;
		case "action": return ACTION_LABELS[hit.action];
		default: return hit.label;
	}
}
/** How many options share `hit`'s name, in any case. */
export function sharing(hits: readonly MentionHit[], hit: MentionHit): number {
	const name = hitName(hit).toLocaleLowerCase();
	return hits.filter((other) => hitName(other).toLocaleLowerCase() === name).length;
}

/**
 * The active option: the one the user moved to, else the first, except in a / list whose first
 * shares its name with another (Chat.md "A shared name never picks itself"): then none, and Enter
 * neither picks nor sends. Recomputed on each answer, so a late one that makes the first shared clears it.
 */
export function activeHit(hits: readonly MentionHit[], moved: string, slash: boolean, all = hits): MentionHit | undefined {
	const chosen = moved ? hits.find((hit) => hit.id === moved) : undefined;
	if (chosen) return chosen;
	const first = hits[0];
	return first && slash && sharing(all, first) > 1 ? undefined : first;
}
/** The shared-name line for the list's first option, when it shares its name. */
export function sharedNote(hits: readonly MentionHit[], all = hits): string | undefined {
	const first = hits[0];
	const n = first ? sharing(all, first) : 0;
	return n > 1 ? sharedLine(n, hitName(first!), sharing(hits, first!) < n) : undefined;
}
/** The next active option for ↑ or ↓: with none active, ↓ goes to the first and ↑ to the last. */
export function stepHit(hits: readonly MentionHit[], index: number, way: "up" | "down"): MentionHit | undefined {
	if (hits.length === 0) return undefined;
	if (index < 0) return way === "down" ? hits[0] : hits[hits.length - 1];
	return hits[(index + (way === "down" ? 1 : hits.length - 1)) % hits.length];
}

/**
 * The / list, in this order: Snippets, "<Agent> commands", Skills (every copy with its source and
 * location) and Actions. Each group shows its own state under its heading while it has no answer;
 * a group with no match and no state is left out.
 */
export function slashGroups(query: string, skills: GroupState<SkillHit>, actions: readonly ComposerAction[], extras: SlashExtras = {}): MentionGroups {
	const groups: MentionGroup[] = [];
	let more = false;
	const state = (label: string, status: NonNullable<MentionGroup["status"]>, note: string) => groups.push({ label, hits: [], status, note });
	if (extras.snippets !== undefined) {
		const found = extras.snippets;
		if (found === "loading") state("Snippets", "loading", GROUP_LOADING);
		else if (found === "error") state("Snippets", "error", SNIPPETS_FAILED);
		else {
			const [group, cut] = capped("Snippets", found.filter((item) => has(item.name, query)).map((item): MentionHit => ({
				id: `snippet:${item.name}`, label: item.name, detail: "snippet", name: `${item.name}, snippet`, type: "snippet", snippet: item,
			})));
			if (group.hits.length) groups.push(group);
			more ||= cut;
		}
	}
	if (extras.commands !== undefined) {
		const { agent, state: found } = extras.commands;
		const label = commandsLabel(agent);
		if (found === "loading") state(label, "loading", GROUP_LOADING);
		else if (found === "error") state(label, "error", commandsFailed(agent));
		else if (found === "idle-only") state(label, "idle-only", commandsIdleOnly(agent));
		else {
			const hits = found.filter((command) => has(command.name, query)).map((command): MentionHit => ({
				id: `command:${command.id}`, label: `/${command.name}`, detail: command.description, name: `/${command.name}, ${agent} command, ${command.description}`, type: "command", command,
			}));
			if (hits.length) groups.push({ label, hits });
		}
	}
	if (skills === "loading") state("Skills", "loading", GROUP_LOADING);
	const [skillGroup, skillsCut] = capped("Skills", skills === "loading" || skills === "error" ? [] : skills.filter((skill) => has(skill.name, query)).map((skill): MentionHit => ({
		// Lokkit's own copy has no folder to show: its source says where it is.
		id: `skill:${skill.id}`, label: skill.name, detail: skill.source === "lokkit" ? SOURCE_WORDS.lokkit : `${SOURCE_WORDS[skill.source]} · ${skill.location}`,
		name: skill.source === "lokkit" ? `${skill.name}, Lokkit skill` : `${skill.name}, ${SOURCE_WORDS[skill.source]} skill, ${skill.location}`, type: "skill", skill,
	})));
	if (skillGroup.hits.length) groups.push(skillGroup);
	more ||= skillsCut;
	const here = new Set(actions.map((action) => action.id));
	const actionHits = ACTION_ORDER.filter((id) => here.has(id) && has(ACTION_LABELS[id], query))
		.map((id): MentionHit => ({ id: `action:${id}`, label: ACTION_LABELS[id], detail: "", name: ACTION_LABELS[id], type: "action", action: id }));
	if (actionHits.length) groups.push({ label: "Actions", hits: actionHits });
	return { groups, more };
}

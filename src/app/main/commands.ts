// M11c: the agents' own commands Lokkit runs natively, and only those: the inventory verified live
// in spike/chat/CHECKLIST.md ("The inventory", probes P19–P25 and R0–R6, 2026-12-21). Pure: no I/O,
// no SDK, no child process. A command is never emulated with a model prompt, and typed text is
// never turned into one (slashLeading keeps it text).
import type { Cli, Mode } from "./policy.ts";

/** One argument a command takes, in Lokkit's words. */
export interface CommandArg {
	key: string;
	label: string;
	help?: string;
	kind: "text";
	required: boolean;
	/** At most this many characters (code points). */
	max: number;
}

export interface CommandSpec {
	/** Canonical id, `<cli>.<name>`: what the window names and the driver maps. */
	id: string;
	cli: Cli;
	/** The command's own name, shown as "/<name>". */
	name: string;
	/** Lokkit's one-line description; an agent's listing text is never shown. */
	description: string;
	args: readonly CommandArg[];
	/** Whether the native dialog confirms it first. None of the verified commands needs one. */
	confirm: boolean;
	/** The session modes it runs in. */
	modes: readonly Mode[];
}

const ALL_MODES: readonly Mode[] = ["home", "plan", "build"];
const COMPACT = "Summarize the conversation so far to free up context.";

export const COMMANDS: readonly CommandSpec[] = [
	{ id: "claude.context", cli: "claude", name: "context", description: "Show how much of the context window this conversation uses.", args: [], confirm: false, modes: ALL_MODES },
	{ id: "claude.usage", cli: "claude", name: "usage", description: "Show this session's cost and your plan's usage.", args: [], confirm: false, modes: ALL_MODES },
	{
		id: "claude.compact", cli: "claude", name: "compact", description: COMPACT, confirm: false, modes: ALL_MODES,
		args: [{ key: "instructions", label: "Instructions", help: "Optional. What the summary should keep, in one line.", kind: "text", required: false, max: 2000 }],
	},
	{ id: "codex.compact", cli: "codex", name: "compact", description: COMPACT, args: [], confirm: false, modes: ALL_MODES },
	// Uncommitted changes only: the other review targets weren't probed (CHECKLIST, "Not probed"). Conversations only (ADR-0035, L21): in a worker, a planner included, its turn would land in the worker's thread mid-task.
	{ id: "codex.review", cli: "codex", name: "review", description: "Review the uncommitted changes in this project, read-only.", args: [], confirm: false, modes: ["home"] },
];

/** A run that doesn't end in this long is stopped and fails (no retry). */
export const COMMAND_TIMEOUT_MS = 10 * 60_000;

/** The Codex version the inventory was verified on (P23–P25, R4); an older or unreadable one lists none. */
export const CODEX_VERIFIED: readonly [number, number, number] = [0, 179, 0];

export type CommandResult = { ok: true } | { ok: false; error: string };

/** A command row being run: its row id, name, and how it ended early. */
export interface RunningCommand {
	row: string;
	name: string;
	output: string[];
	timer: ReturnType<typeof setTimeout> | undefined;
	timedOut: boolean;
	/** Its "running" row went out: a row that ends first sends it before its end, so the window always sees both. */
	shown?: boolean;
}

/** Lokkit's words for a refused command run. */
export const COMMAND_REFUSALS = {
	ended: "The session has ended. Nothing ran.",
	busy: (agent: string) => `Commands run when ${agent} is idle. Nothing ran.`,
	unsupported: (agent: string) => `${agent} can't run that command here. Nothing ran.`,
	timedOut: (name: string, minutes: number) => `/${name} didn't finish within ${minutes} minutes, so Lokkit stopped it.`,
	ended_during: "The session ended before the command finished.",
} as const;

/** What the window gets of a command: its spec without the driver's details. */
export interface CommandInfo {
	id: string;
	name: string;
	description: string;
	args: readonly CommandArg[];
	confirm: boolean;
}

export function commandSpec(cli: Cli, id: string): CommandSpec | undefined {
	return COMMANDS.find((c) => c.cli === cli && c.id === id);
}

export function commandInfo(spec: CommandSpec): CommandInfo {
	return { id: spec.id, name: spec.name, description: spec.description, args: spec.args, confirm: spec.confirm };
}

/** An entry of Claude's own listing (`supportedCommands()`), as much of it as Lokkit reads. */
export interface ListedCommand {
	name: string;
	aliases?: readonly string[];
	builtin?: boolean;
}

/**
 * The Claude commands this session can run in `mode`: a spec runs when the listing marks its name
 * (or an alias of that name) builtin, and nothing else is named like it. A user's, project's,
 * plugin's or MCP command with the same name or alias could take the dispatch, so it fails closed.
 * A listing without builtin markers (an older CLI) lists none.
 */
export function claudeCommands(listed: readonly ListedCommand[], mode: Mode): string[] {
	const names = (c: ListedCommand) => [c.name, ...(Array.isArray(c.aliases) ? c.aliases : [])];
	return COMMANDS.filter((spec) => spec.cli === "claude" && spec.modes.includes(mode)).filter((spec) => {
		const own = listed.some((c) => c.builtin === true && names(c).includes(spec.name));
		const shadowed = listed.some((c) => c.builtin !== true && names(c).includes(spec.name));
		return own && !shadowed;
	}).map((spec) => spec.id);
}

/** Codex's version from initialize's `userAgent` (`codex_cli_rs/0.179.0 (…)`): the first `x.y.z` after the first slash. */
export function codexVersion(userAgent: string): [number, number, number] | undefined {
	const match = /^[^/\s]+\/(\d+)\.(\d+)\.(\d+)/.exec(userAgent);
	return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

/** The Codex commands this session can run in `mode`: none before the verified version. */
export function codexCommands(userAgent: string, mode: Mode): string[] {
	const version = codexVersion(userAgent);
	if (!version) return [];
	const order = version[0] - CODEX_VERIFIED[0] || version[1] - CODEX_VERIFIED[1] || version[2] - CODEX_VERIFIED[2];
	if (order < 0) return [];
	return COMMANDS.filter((spec) => spec.cli === "codex" && spec.modes.includes(mode)).map((spec) => spec.id);
}

/** A control character, or a line or paragraph separator: an argument is one line of plain text. */
const isControl = (c: string) => {
	const n = c.codePointAt(0) ?? 0;
	return n < 0x20 || (n >= 0x7f && n <= 0x9f) || n === 0x2028 || n === 0x2029;
};

export type CheckedArgs = { ok: true; values: Record<string, string> } | { ok: false; error: string };

/**
 * A run's arguments: a plain object with only the spec's keys, each a string; trimmed; one line,
 * no control characters; within its limit; required ones present. An empty optional one is left out.
 */
export function checkArgs(spec: CommandSpec, values: unknown): CheckedArgs {
	if (typeof values !== "object" || values === null || Array.isArray(values) || Object.getPrototypeOf(values) !== Object.prototype) return { ok: false, error: "The command's arguments aren't valid." };
	const given = values as Record<string, unknown>;
	if (Object.keys(given).some((key) => !spec.args.some((a) => a.key === key))) return { ok: false, error: `/${spec.name} doesn't take that argument.` };
	const out: Record<string, string> = {};
	for (const arg of spec.args) {
		const raw = given[arg.key];
		if (raw !== undefined && typeof raw !== "string") return { ok: false, error: `${arg.label} must be text.` };
		const value = (raw ?? "").trim();
		if ([...value].some(isControl)) return { ok: false, error: `${arg.label} must be one line of plain text.` };
		if ([...value].length > arg.max) return { ok: false, error: `${arg.label} can be at most ${arg.max.toLocaleString("en-US")} characters.` };
		if (!value) {
			if (arg.required) return { ok: false, error: `${arg.label} is required.` };
			continue;
		}
		out[arg.key] = value;
	}
	return { ok: true, values: out };
}

/** The user message that runs a Claude command natively: `/<name>`, then its arguments on the same line. */
export function claudeCommandText(spec: CommandSpec, values: Record<string, string>): string {
	const rest = spec.args.map((a) => values[a.key]).filter((v): v is string => v !== undefined && v !== "");
	return [`/${spec.name}`, ...rest].join(" ");
}

/**
 * Whether Claude Code would dispatch this text as a command: its first non-space character is `/`.
 * Wider than the CLI needs (P20c–P20e: only a leading `/` naming a command dispatches), so a CLI
 * change to trimming can't run typed text. Such a message is sent with `client_composed`.
 */
export function slashLeading(text: string): boolean {
	return /^\s*\//.test(text);
}

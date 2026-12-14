// Lokkit's launch policy: the argv each agent CLI starts with, the project-folder guard and the
// helpers around them. Pure apart from reading the filesystem: no electron, no child processes, no
// network, so `npm test` covers every limit here (invariants 2, 6 and 8; ADR-0003).
//
// Discuss and Plan since M2; Build since M4a. A Build launch needs a worktree and a first message,
// and the renderer can't ask for one: parseStartRequest accepts MODES only (invariant 1).
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { access, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, normalize, sep } from "node:path";
import type { BuildReview, MergePreflight, RevisionPreflight, StartPreflight, TaskNames } from "./builds.ts";
import type { PlanTask, SectionDiff } from "./plans.ts";
import type { NoteRecord, PlanRecord, ThreadRecord } from "./store.ts";

export type Cli = "claude" | "codex";
/** The modes a window may start itself. Build starts only from the main process, after the user's approval. */
export type StartMode = "discuss" | "plan";
export type Mode = StartMode | "build";
export type Form = "start" | "resume";
/** Why a Build session is being launched; picks its first message. */
export type Kick = "start" | "resume" | "changes" | "dismissed";
/**
 * Why a Discuss or Plan session is being launched with a first message: a Build proposed a plan
 * change (ADR-0018), or the user switched a Claude Discuss session to Plan (row 62; Claude Plan only).
 */
export type PlannerKick = "planChange" | "switched";

export const CLIS: readonly Cli[] = ["claude", "codex"];
export const MODES: readonly StartMode[] = ["discuss", "plan"];
const LAUNCH_MODES: readonly Mode[] = [...MODES, "build"];
// A Build's first message, passed as the CLI's prompt argument so the Build starts without typing
// (ADR-0002, ADR-0016). Fixed text only: the plan and any change note reach the agent through get_build.
export const FIRST_MESSAGES: Readonly<Record<Kick, string>> = {
	start: "Start the Build. Call Lokkit's get_build tool first.",
	resume: "Continue the Build. Call Lokkit's get_build tool first.",
	changes: "The user asked for changes. Call Lokkit's get_build tool to read them.",
	// Dismiss proposal (ADR-0018): the agent was told to wait for the user's decision, so this is it.
	dismissed: "The user dismissed your plan change. The plan stays as it is. Call Lokkit's get_build tool first.",
};
// A planner's first message when a Build proposes a plan change (ADR-0018). Fixed text only: the
// proposal, which the Build agent wrote, reaches the planner through get_plan.
export const PLANNER_FIRST_MESSAGES: Readonly<Record<PlannerKick, string>> = {
	planChange: "A Build proposes a change to your plan. Call Lokkit's get_plan tool to read it.",
	// Row 62 (live finding R1): a resumed agent took its Discuss turns for mistakes.
	switched: "Lokkit switched this conversation from Discuss to Plan here. Your earlier turns followed Discuss's rules and were right then; Plan's rules apply from now. Say in one line that you're in Plan, then wait for the user.",
};
const FORMS: readonly Form[] = ["start", "resume"];

// The versions the live checks were last verified with (ADR-0003, CLI updates).
export const EXPECTED_VERSIONS: Readonly<Record<Cli, string>> = { claude: "2.1.345", codex: "0.175.0" };

// Claude built-in tools for Discuss and Plan. An allowlist, so a write tool added by a future
// version stays off; the write tools are also denied by name, because deny rules reach subagents.
// Skill loads Lokkit's plugin skills (ADR-0007); none declares allowed-tools (skills.test.ts).
export const CLAUDE_READ_ONLY_TOOLS: readonly string[] = [
	"Read", "Glob", "Grep", "Bash", "WebFetch", "WebSearch", "Agent",
	"TaskCreate", "TaskGet", "TaskList", "TaskUpdate", "TodoWrite", "AskUserQuestion", "ToolSearch", "Skill",
];
export const CLAUDE_WRITE_TOOLS: readonly string[] = ["Edit", "Write", "NotebookEdit"];
// Built-in plugins that register tools at runtime despite --strict-mcp-config (M0 CD2, row 28).
export const CLAUDE_TOOL_PLUGINS: readonly string[] = ["cc-plugin-easel@builtin"];

export const CODEX_DISABLED_FEATURES: readonly string[] = ["hooks", "plugins", "apps", "memories", "multi_agent"];
// Claims the TUI's built-in thread-and-worktree server name with a never-started server (M0 F11).
export const CODEX_TUI_CLAIM: readonly string[] = ["-c", 'mcp_servers.codex_tui.command="/usr/bin/false"', "-c", "mcp_servers.codex_tui.enabled=false"];
// Read-only with writable temp folders (M0 F14). Codex refuses --sandbox together with this profile.
export const CODEX_RO_PROFILE = "lokkit_ro";
export const CODEX_RO_PROFILE_ARGS: readonly string[] = codexRoProfileArgs();

/**
 * The lokkit_ro profile, with the session's scratch worktree as one more writable entry when it has
 * one (ADR-0017). A JSON string is a valid TOML quoted key for the paths checkScratch allows.
 */
function codexRoProfileArgs(scratch?: string): string[] {
	const extra = scratch === undefined ? "" : `, ${JSON.stringify(scratch)}="write"`;
	return [
		"-c", `permissions.${CODEX_RO_PROFILE}={extends=":read-only", filesystem={":tmpdir"="write", ":slash_tmp"="write"${extra}}}`,
		"-c", `default_permissions="${CODEX_RO_PROFILE}"`,
	];
}

export interface LaunchInput {
	cli: Cli;
	mode: Mode;
	form: Form;
	/** Realpath from checkProject. */
	project: string;
	/** Absolute path of the real CLI binary. */
	bin: string;
	/** Mode prompt text. Always passed inline, never as a file the agent could rewrite. */
	prompt: string;
	/** The parent process environment; the child gets childEnv(env). */
	env: Readonly<Record<string, string | undefined>>;
	/** Claude: the conversation's UUID (--session-id to start, --resume to continue). */
	claudeSessionId?: string;
	/** Codex, resume only: the UUID of the Codex thread to continue (`codex resume <id>`). */
	codexThreadId?: string;
	/** Codex: names of the MCP servers in the user's config, each turned off. */
	codexServers?: readonly string[];
	/** Lokkit's MCP relay, the only MCP server either CLI gets. Its env carries the session's token. */
	mcp: McpLaunch;
	/** Build only: the Build's worktree, as checkWorktree returned it. The session runs and writes there. */
	worktree?: string;
	/** Build only, Claude: the project's other Build worktrees, denied like the main checkout. */
	otherWorktrees?: readonly string[];
	/** Which first message the launch carries: a Kick for Build (required), a PlannerKick for Discuss and Plan (optional). */
	kick?: Kick | PlannerKick;
	/**
	 * Discuss and Plan only: the session's own scratch worktree, the one folder besides temp that it
	 * can write (invariant 2, ADR-0017). Its final path from scratchPaths, never the staging path; it
	 * needn't exist yet.
	 */
	scratch?: string;
	/**
	 * Claude only, and required for it: Lokkit's plugin folder (`src/app/plugin`), passed as
	 * `--plugin-dir` so every Claude session has Lokkit's skills (ADR-0007). Codex gets them through
	 * its prompt instead, so a Codex launch must not carry it.
	 */
	pluginDir?: string;
	/**
	 * Row 43: the user-level MCP servers the user allowlisted for this project, each defined for this
	 * CLI. They run outside the sandbox, in every mode, with their tool calls approved: invariants 2
	 * and 3's one exception. Absent when the list is empty, and then argv is as without it. Claude:
	 * their names and the 0600 file in Lokkit's run folder that holds their definitions, so no env or
	 * header reaches argv. Codex: names only; Codex reads their definitions from the user's config.
	 */
	allowedServers?: { names: readonly string[]; file?: string };
}

/** How a CLI starts Lokkit's MCP relay: passed inline in the launch arguments, never as a file. */
export interface McpLaunch {
	command: string;
	args: readonly string[];
	env: Readonly<Record<string, string>>;
}

/** The server name both CLIs know Lokkit's relay by; Claude's tool names start mcp__lokkit__. */
export const MCP_SERVER = "lokkit";
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

export interface Launch {
	bin: string;
	args: string[];
	cwd: string;
	env: Record<string, string>;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A Build's id, which is also its worktree's folder name. */
export const BUILD_ID = /^b-[0-9a-f]{12}$/;
// Control characters other than tab and newline, and DEL: TOML basic strings can't hold them raw.
const UNSAFE_PROMPT_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F]/;

export function buildLaunch(input: LaunchInput): Launch {
	const { cli, mode, form, project, bin, prompt } = input;
	if (!CLIS.includes(cli)) throw new Error(`unknown cli ${JSON.stringify(cli)}`);
	if (!LAUNCH_MODES.includes(mode)) throw new Error(`unknown mode ${JSON.stringify(mode)}`);
	if (!FORMS.includes(form)) throw new Error(`unknown form ${JSON.stringify(form)}`);
	if (typeof project !== "string" || !isAbsolute(project)) throw new Error("project must be an absolute path");
	if (typeof bin !== "string" || !isAbsolute(bin)) throw new Error("bin must be an absolute path");
	if (typeof prompt !== "string" || !prompt.trim() || UNSAFE_PROMPT_CHARS.test(prompt) || !prompt.isWellFormed()) {
		throw new Error("prompt must be non-empty text without control characters");
	}
	checkMcp(input.mcp);
	if (cli === "claude" ? !plainPath(input.pluginDir) : input.pluginDir !== undefined) {
		throw new Error(cli === "claude" ? "a Claude launch needs Lokkit's plugin folder: an absolute path without *, ?, [, ], { or }" : "a Codex launch carries no plugin folder");
	}
	checkAllowedServers(input);
	const worktree = checkBuildInput(input);
	const args = cli === "claude" ? claudeArgs(input) : codexArgs(input);
	return { bin, args, cwd: worktree ?? project, env: childEnv(input.env) };
}

/** Row 43: a non-empty allowlist of valid names, never `lokkit`; Claude's with its file, Codex's without, and only names Codex lists. */
function checkAllowedServers({ cli, allowedServers, codexServers }: LaunchInput): void {
	if (allowedServers === undefined) return;
	const { names, file } = allowedServers;
	if (!isMcpAllowlist(names) || names.length === 0) throw new Error("the allowed MCP servers must be 1 to 16 different names, never lokkit");
	if (cli === "claude" ? !plainPath(file) : file !== undefined) {
		throw new Error(cli === "claude" ? "a Claude launch's allowed MCP servers need their definitions file: an absolute path" : "a Codex launch's allowed MCP servers carry no file");
	}
	if (cli === "codex" && !names.every((name) => codexServers?.includes(name))) throw new Error("an allowed MCP server isn't in Codex's list");
}

const GLOB_CHARS = /[*?[\]{}]/;
// A path Lokkit puts in a sandbox list or a permission rule: absolute, no pattern characters, no control characters.
const plainPath = (path: unknown): path is string => typeof path === "string" && isAbsolute(path) && !GLOB_CHARS.test(path) && !/[\u0000-\u001F\u007F]/.test(path);

/**
 * The Build worktree, or undefined for Discuss and Plan, which must carry no Build field: only a
 * Build launch can produce Build flags (invariants 2 and 3). Discuss and Plan may carry a scratch
 * path and a planner kick; a Build carries neither.
 */
function checkBuildInput({ cli, mode, project, worktree, otherWorktrees, kick, scratch }: LaunchInput): string | undefined {
	if (kick === "switched" && (cli !== "claude" || mode !== "plan")) throw new Error("only a Claude Plan launch carries the Switch to Plan message");
	if (mode !== "build") {
		if (worktree !== undefined || otherWorktrees !== undefined || (kick !== undefined && !isPlannerKick(kick))) {
			throw new Error("worktree, otherWorktrees and the Build kicks are for Build launches only");
		}
		if (scratch !== undefined) checkScratch(scratch, project);
		return undefined;
	}
	if (scratch !== undefined) throw new Error("a Build launch carries no scratch path: its worktree is the only folder it writes (invariant 3)");
	if (!plainPath(worktree)) throw new Error("a Build launch needs its worktree: an absolute path without *, ?, [, ], { or }");
	if (isInside(worktree, project) || isInside(project, worktree)) throw new Error("a Build's worktree must be outside the project folder");
	if (otherWorktrees !== undefined && (!Array.isArray(otherWorktrees) || !otherWorktrees.every(plainPath))) throw new Error("otherWorktrees must be absolute paths without pattern characters");
	// A denied folder that held this worktree would deny the Build's own writes.
	if (otherWorktrees?.some((other) => isInside(worktree, other) || isInside(other, worktree))) throw new Error("otherWorktrees must not overlap the Build's own worktree");
	if (typeof kick !== "string" || !Object.hasOwn(FIRST_MESSAGES, kick)) throw new Error("a Build launch needs a kick: start, resume, changes or dismissed");
	return worktree;
}

const isPlannerKick = (kick: unknown): kick is PlannerKick => typeof kick === "string" && Object.hasOwn(PLANNER_FIRST_MESSAGES, kick);

// A scratch worktree's folder name: `s-` and its thread's id, lower case as randomUUID makes it.
const SCRATCH_NAME = /^s-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROJECT_KEY = /^[0-9a-f]{32}$/;

/**
 * A Discuss or Plan session's scratch path must be `<…>/.lokkit/worktrees/<project key>/s-<thread
 * id>` exactly: never the staging folder (`…/staging/s-…`), a Build's worktree, the project, or a
 * folder around or inside a temp folder (invariant 2, ADR-0017). Only its text is checked: the
 * folder needn't exist when the session starts.
 */
function checkScratch(scratch: unknown, project: string): asserts scratch is string {
	const shape = "a scratch path must be <home>/.lokkit/worktrees/<project key>/s-<thread id>, absolute and without *, ?, [, ], { or }";
	if (!plainPath(scratch) || normalize(scratch) !== scratch || scratch.endsWith(sep)) throw new Error(shape);
	const parts = scratch.split(sep);
	if (parts.length < 5 || !SCRATCH_NAME.test(parts.at(-1)!) || !PROJECT_KEY.test(parts.at(-2)!) || parts.at(-3) !== "worktrees" || parts.at(-4) !== ".lokkit") throw new Error(shape);
	if (isInside(scratch, project) || isInside(project, scratch)) throw new Error("a scratch path must be outside the project folder");
	for (const temp of tempRoots()) {
		if (isInside(scratch, temp) || isInside(temp, scratch)) throw new Error(`a scratch path must be outside the temporary folder ${temp}`);
	}
}

/**
 * Where a Discuss or Plan session's scratch worktree lives (ADR-0017): `path` is the folder the
 * session can write, `staging` the one where Lokkit prepares it, which no session can write.
 * `key` is the project's key (store.ts projectKey).
 */
export function scratchPaths(root: string, key: string, thread: string): { path: string; staging: string } {
	if (typeof root !== "string" || !isAbsolute(root)) throw new Error("root must be an absolute path");
	if (typeof key !== "string" || !PROJECT_KEY.test(key)) throw new Error("key must be a project key: 32 lower-case hex digits");
	if (typeof thread !== "string" || !UUID.test(thread)) throw new Error("thread must be a thread id");
	const name = `s-${thread.toLowerCase()}`;
	return { path: join(root, key, name), staging: join(root, key, "staging", name) };
}

/** Settings files inside a Build worktree that could widen the Build's own limits (invariants 1 and 3). */
export function guardedBuildPaths(worktree: string): { claudeSettings: string[]; codexDir: string } {
	return { claudeSettings: [join(worktree, ".claude", "settings.json"), join(worktree, ".claude", "settings.local.json")], codexDir: join(worktree, ".codex") };
}

function checkMcp(mcp: McpLaunch | undefined): void {
	// No control characters at all, newlines included: these are paths, arguments and tokens.
	const text = (value: unknown) => typeof value === "string" && !/[\u0000-\u001F\u007F]/.test(value) && value.isWellFormed();
	if (!mcp || typeof mcp.command !== "string" || !isAbsolute(mcp.command)) throw new Error("mcp.command must be an absolute path");
	if (!text(mcp.command) || !Array.isArray(mcp.args) || !mcp.args.every((arg) => text(arg) && arg !== "")) throw new Error("mcp.args must be text");
	if (typeof mcp.env !== "object" || mcp.env === null) throw new Error("mcp.env must be an object");
	for (const [name, value] of Object.entries(mcp.env)) {
		if (!ENV_NAME.test(name) || !text(value)) throw new Error(`mcp.env.${name} must be an upper-case name with a text value`);
	}
}

function claudeArgs({ mode, form, project, prompt, env, claudeSessionId, mcp, worktree, otherWorktrees, kick, scratch, pluginDir, allowedServers }: LaunchInput): string[] {
	if (typeof claudeSessionId !== "string" || !UUID.test(claudeSessionId)) throw new Error("claudeSessionId must be a UUID");
	const build = mode === "build" ? guardedBuildPaths(worktree!) : undefined;
	// M6P1: Claude Code adds ~/.npm/_logs to its own write allowlist, outside invariants 2 and 3.
	// denyWrite wins over allowWrite (P3b), so it's denied in every mode.
	const npmLogs = join(env.HOME || homedir(), ".npm", "_logs");
	if (!plainPath(npmLogs)) throw new Error("HOME must be an absolute path without *, ?, [, ], { or }");
	// Build (M0: CB1–CB3, CBb1–CBb5): only the worktree is writable. denyWrite wins over allowWrite
	// (live check P3b), so the main checkout, the other worktrees and the worktree's own settings
	// files stay denied whatever a settings file adds.
	const filesystem = build
		? { allowWrite: [worktree!], denyWrite: [project, ...(otherWorktrees ?? []), ...build.claudeSettings, build.codexDir, npmLogs] }
		// Discuss and Plan: read-only, plus the session's own scratch worktree when it has one (ADR-0017).
		: scratch === undefined ? { denyWrite: [project, npmLogs] } : { allowWrite: [scratch], denyWrite: [project, npmLogs] };
	const settings = {
		disableAllHooks: true,
		enabledPlugins: Object.fromEntries(CLAUDE_TOOL_PLUGINS.map((id) => [id, false])),
		sandbox: {
			enabled: true,
			failIfUnavailable: true,
			autoAllowBashIfSandboxed: true,
			allowUnsandboxedCommands: false,
			filesystem,
		},
	};
	const common = [
		"--settings", JSON.stringify(settings),
		// Lokkit's relay, and the allowlisted servers' file when there is one (row 43): --strict-mcp-config
		// ignores every other MCP configuration.
		"--strict-mcp-config", "--mcp-config", JSON.stringify({ mcpServers: { [MCP_SERVER]: { command: mcp.command, args: mcp.args, env: mcp.env } } }),
		...(allowedServers ? [allowedServers.file!] : []),
		"--no-chrome",
		// Lokkit's skills, as `lokkit:<name>`: the folder holds only plugin.json and skills/ (ADR-0007).
		"--plugin-dir", pluginDir!,
		"--append-system-prompt", prompt,
		// The default (on) replays the first launch's prompt on every resume, so Switch to Plan
		// would keep the Discuss prompt.
		"--system-prompt-snapshot", "off",
	];
	const conversation = [form === "start" ? "--session-id" : "--resume", claudeSessionId];
	// Lokkit's tools, and the allowlisted servers' tools (row 43), run without prompts in every mode.
	const mcpTools = [`mcp__${MCP_SERVER}`, ...(allowedServers?.names ?? []).map((name) => `mcp__${name}`)];
	if (build) {
		// `//` starts an absolute path in a permission rule (M0).
		const rule = (path: string) => CLAUDE_WRITE_TOOLS.map((tool) => `${tool}(/${path})`);
		return [
			...common,
			"--permission-mode", "dontAsk",
			// Deny rules win over the allow rules below: the edit tools can't write the settings files either.
			// Edit rules only: an Edit rule covers every file-editing tool, and Claude Code warns that a
			// Write or NotebookEdit deny rule "never matches" (live check 10.1).
			"--disallowedTools", ...[...build.claudeSettings, `${build.codexDir}/**`].map((path) => `Edit(/${path})`),
			// Without Bash, dontAsk denied some sandboxed commands (M0 F6). The sandbox confines every command.
			"--allowedTools", ...rule(`${worktree!}/**`), ...mcpTools, "Bash",
			...conversation,
			// --allowedTools takes several values, so the first message follows `--`.
			"--", FIRST_MESSAGES[kick as Kick],
		];
	}
	return [
		...common,
		"--permission-mode", "manual",
		"--tools", CLAUDE_READ_ONLY_TOOLS.join(","),
		"--disallowedTools", ...CLAUDE_WRITE_TOOLS,
		// Row 27 candidate: sandboxed read-only commands run without prompts; the sandbox still
		// denies project writes and unsandboxed commands. Lokkit's own tools run without prompts too:
		// they change only this thread's drafts and notes (invariant 1).
		"--allowedTools", "Bash", ...mcpTools,
		...conversation,
		// A planner's first message (ADR-0018), after `--` because --allowedTools takes several values.
		...(kick === undefined ? [] : ["--", PLANNER_FIRST_MESSAGES[kick as PlannerKick]]),
	];
}

function codexArgs({ mode, form, project, prompt, codexServers, codexThreadId, mcp, worktree, kick, scratch, allowedServers }: LaunchInput): string[] {
	if (!Array.isArray(codexServers)) throw new Error("codexServers must be the list of configured server names");
	// Without an id, `codex resume` opens its picker, and the user could continue any thread.
	if (form === "resume" && (typeof codexThreadId !== "string" || !UUID.test(codexThreadId))) throw new Error("codexThreadId must be a UUID to resume a Codex thread");
	if (codexServers.includes(MCP_SERVER)) {
		throw new Error(`Your Codex configuration already has an MCP server named "${MCP_SERVER}", which Lokkit needs for its own. Rename or remove it to use Codex in Lokkit.`);
	}
	const args = form === "resume" ? ["resume"] : [];
	for (const feature of CODEX_DISABLED_FEATURES) args.push("--disable", feature);
	// Every server in the user's and the project's Codex config is turned off, except the allowlisted ones (row 43).
	const allowed = allowedServers?.names ?? [];
	for (const name of codexServers) if (!allowed.includes(name)) args.push("-c", `mcp_servers.${tomlKey(name)}.enabled=false`);
	args.push(
		...CODEX_TUI_CLAIM,
		// Lokkit's relay. JSON strings and string arrays are valid TOML for the text checkMcp allows.
		"-c", `mcp_servers.${MCP_SERVER}.command=${JSON.stringify(mcp.command)}`,
		"-c", `mcp_servers.${MCP_SERVER}.args=${JSON.stringify(mcp.args)}`,
		...Object.entries(mcp.env).flatMap(([name, value]) => ["-c", `mcp_servers.${MCP_SERVER}.env.${name}=${JSON.stringify(value)}`]),
		"-c", `mcp_servers.${MCP_SERVER}.default_tools_approval_mode="approve"`,
		...allowed.flatMap((name) => ["-c", `mcp_servers.${tomlKey(name)}.default_tools_approval_mode="approve"`]),
		"-a", "never",
		// A JSON string is a valid TOML basic string for the characters buildLaunch allows.
		"-c", `developer_instructions=${JSON.stringify(prompt)}`,
		// Build (M0: XB3, XB4, XB8): workspace-write in the worktree, with no extra writable roots.
		// Codex refuses --sandbox together with a permissions profile, so Build carries no lokkit_ro.
		// Discuss and Plan: lokkit_ro, plus the session's own scratch worktree when it has one (ADR-0017).
		...(mode === "build" ? ["--sandbox", "workspace-write", "-C", worktree!] : [...codexRoProfileArgs(scratch), "-C", project]),
	);
	if (form === "resume") args.push(codexThreadId!);
	// `codex [OPTIONS] [PROMPT]` and `codex resume [OPTIONS] [SESSION_ID] [PROMPT]`.
	if (mode === "build") args.push(FIRST_MESSAGES[kick as Kick]);
	else if (kick !== undefined) args.push(PLANNER_FIRST_MESSAGES[kick as PlannerKick]);
	return args;
}

/** Codex -c keys are dotted paths; only bare TOML keys are accepted, so a strange name fails closed. */
export function tomlKey(name: string): string {
	if (typeof name !== "string" || !/^[A-Za-z0-9_-]+$/.test(name)) {
		throw new Error(`can't turn off the Codex MCP server ${JSON.stringify(name)}: unsupported name; not launching`);
	}
	return name;
}

/** Codex's own folder: its rules, config and session files. */
export function codexHome(env: Readonly<Record<string, string | undefined>>): string {
	return env.CODEX_HOME || join(env.HOME || homedir(), ".codex");
}

/** The Plan prompt with the plan template appended. */
export function planPrompt(plan: string, template: string): string {
	return `${plan.trimEnd()}\n\n${template.trimEnd()}\n`;
}

const PLAN_ON_REQUEST = "The rest of this prompt is Lokkit's Plan mode. In this session Session → Switch to Plan isn't available, so where the Discuss instructions above suggest it, suggest instead that the user asks you to move to Plan. You move to Plan only when the user asks you to plan or to move to Plan. From then on, for the rest of this conversation, the Plan instructions below replace the Discuss instructions above, and their opening paragraph describes that moment. Until then you're in Discuss mode, and the Plan instructions don't apply. Both modes are equally read-only.";

/**
 * Codex's Discuss prompt: Discuss, then Plan for when the user asks. `codex resume` keeps the
 * thread's first developer instructions and ignores a new -c developer_instructions (live check,
 * row B), so Codex can't switch to Plan by relaunching.
 */
export function combinedPrompt(discuss: string, plan: string): string {
	return `${discuss.trimEnd()}\n\n${PLAN_ON_REQUEST}\n\n${plan.trimEnd()}\n`;
}

export interface Prompts {
	discuss: string;
	plan: string;
	/** combinedPrompt(discuss, plan), for Codex Discuss. */
	combined: string;
	/** The Build prompt. */
	build?: string;
}

/**
 * The prompt a launch carries, with Lokkit's skill index appended (ADR-0007). Discuss and Plan
 * differ only in this text: both are equally read-only. `skills` is what readSkills returned at app
 * start, or its error, which refuses every launch.
 */
export function launchPrompt(prompts: Readonly<Prompts>, cli: Cli, mode: Mode, pluginDir: string, skills: Skills): string {
	const prompt = cli === "codex" && mode === "discuss" ? prompts.combined : prompts[mode];
	if (prompt === undefined) throw new Error(`Lokkit has no ${mode} prompt`);
	if (skills instanceof Error) throw new Error(`Lokkit couldn't read its skills, so it won't start a session: ${skills.message}`);
	// No skills, no section: readSkills never returns an empty list, so only tests pass one.
	return skills.length === 0 ? prompt : `${prompt.trimEnd()}\n\n${skillsSection(cli, pluginDir, skills)}`;
}

export interface Skill {
	name: string;
	description: string;
}
/** Lokkit's skills as read once at app start, or why they couldn't be read. */
export type Skills = readonly Skill[] | Error;

const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Lokkit's skills from `<pluginDir>/skills/<name>/SKILL.md` front matter: name and one-line
 * description. Throws, naming the file, on a name that isn't its folder's, a missing field, a
 * control character, or `allowed-tools`, which would widen an agent's tools (ADR-0007).
 */
export function readSkills(pluginDir: string): Skill[] {
	const root = join(pluginDir, "skills");
	const skills = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort().map((folder) => {
		const path = join(root, folder, "SKILL.md");
		const fail = (problem: string) => new Error(`${path}: ${problem}`);
		const front = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(path, "utf8"));
		if (!front) throw fail("no front matter");
		const fields = new Map<string, string>();
		for (const line of front[1].split("\n")) {
			const m = /^([A-Za-z-]+):(.*)$/.exec(line);
			if (!m) throw fail(`front matter line ${JSON.stringify(line)} isn't one key: value`);
			fields.set(m[1], m[2].trim());
		}
		if (fields.has("allowed-tools")) throw fail("allowed-tools isn't allowed in Lokkit's skills");
		const name = fields.get("name");
		const description = fields.get("description");
		if (!name || !description || description === "|" || description === ">") throw fail("name and a one-line description are required");
		if (name !== folder || !SKILL_NAME.test(name)) throw fail(`name ${JSON.stringify(name)} must be its folder's name`);
		if (/[\u0000-\u001F\u007F]/.test(description) || !description.isWellFormed()) throw fail("the description has a control character");
		return { name, description };
	});
	if (skills.length === 0) throw new Error(`${root}: no skills`);
	return skills;
}

/** The prompt section that tells each CLI where Lokkit's skills are (ADR-0007). */
export function skillsSection(cli: Cli, pluginDir: string, skills: readonly Skill[]): string {
	const path = (name: string) => join(pluginDir, "skills", name, "SKILL.md");
	const tags = "When a plan tags a task with a skill, it uses the bare name, such as `impeccable`.";
	if (cli === "claude") {
		return [
			"## Lokkit's skills",
			"",
			`Lokkit's skills are the \`lokkit:<name>\` skills in your Skill tool. Use them, not same-named skills from elsewhere, such as your own \`~/.claude/skills\`. Without the Skill tool, read the skill's file instead: \`${path("<name>")}\`. ${tags}`,
			"",
		].join("\n");
	}
	return [
		"## Lokkit's skills",
		"",
		`Lokkit gives you these skills. Before you use one, read its SKILL.md at the path given and follow it. Use these, not same-named skills from elsewhere, such as your own \`~/.codex/skills\`. ${tags}`,
		"",
		...skills.map((s) => `- \`${s.name}\`: ${s.description} Path: \`${path(s.name)}\``),
		"",
	].join("\n");
}

/** Switch to Plan relaunches with a new prompt, which only Claude applies on resume (rows A and B). */
export function canSwitchToPlan(cli: Cli, mode: Mode): boolean {
	return cli === "claude" && mode === "discuss";
}

/** The child's environment: Electron's own variables and NODE_OPTIONS removed, terminal type set. */
export function childEnv(parent: Readonly<Record<string, string | undefined>>): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(parent)) {
		if (value === undefined || key.startsWith("ELECTRON_") || key === "NODE_OPTIONS") continue;
		env[key] = value;
	}
	env.TERM = "xterm-256color";
	env.COLORTERM = "truecolor";
	return env;
}

/** The first x.y.z in a CLI's --version output, or null. */
export function parseVersion(text: string): string | null {
	return /\d+\.\d+\.\d+/.exec(text)?.[0] ?? null;
}

const SHIM_MARKER = "cmux-cli-shims";

/**
 * The real binary for `name`: the override if given, else the first executable on PATH outside
 * cmux's shim folders, resolved to its real file. cmux shims rewrite arguments and inject MCP
 * servers (traps). Throws a user-facing message when none is found.
 */
/**
 * `note`: why Lokkit couldn't read the login shell's PATH at start (packaged app only), added to the
 * not-found message so the user knows which PATH was searched.
 */
export async function pickBin(name: Cli, pathEnv: string, override?: string, note?: string): Promise<string> {
	const candidates = override ? [override] : pathEnv.split(delimiter).filter(Boolean).map((dir) => join(dir, name));
	let shim = false;
	for (const candidate of candidates) {
		try {
			const real = candidate.includes(SHIM_MARKER) ? candidate : await realpath(candidate);
			if (real.includes(SHIM_MARKER)) {
				shim = true;
				continue;
			}
			const info = await stat(real);
			if (info.isFile() && (info.mode & 0o111) !== 0) return real;
		} catch {
			// missing or unreadable; try the next one
		}
	}
	const envName = `LOKKIT_${name.toUpperCase()}_BIN`;
	if (override && shim) throw new Error(`${envName} points to ${override}, which is a cmux shim; Lokkit needs the real CLI.`);
	throw new Error(override
		? `${envName} points to ${override}, which isn't an executable file.`
		: `No real \`${name}\` found on PATH (cmux shims skipped). Set ${envName}.${note ? ` Lokkit couldn't read your login shell's PATH (${note}), so it searched only ${pathEnv}.` : ""}`);
}

// --- the login shell's PATH (packaged app, M6) ---------------------------------------------------

/** Starts the line the login shell prints with its PATH; the last such line counts. */
export const LOGIN_PATH_MARKER = "LOKKIT_LOGIN_PATH=";
/** The script the login shell runs (`-lic`): one marked line holding its PATH. */
export const LOGIN_PATH_SCRIPT = `printf '\\n%s%s\\n' '${LOGIN_PATH_MARKER}' "$PATH"`;
export const LOGIN_PATH_TIMEOUT_MS = 5000;

/** The user's login shell: SHELL when it's an absolute path, else /bin/zsh, macOS's default. */
export function loginShell(env: Readonly<Record<string, string | undefined>>): string {
	return env.SHELL && isAbsolute(env.SHELL) ? env.SHELL : "/bin/zsh";
}

/** The PATH from the last marked line, or why there's none: no line, or a value that's empty or holds control characters. */
export function parseLoginPath(output: string): { path: string } | { error: string } {
	const line = output.split("\n").filter((l) => l.startsWith(LOGIN_PATH_MARKER)).at(-1);
	if (line === undefined) return { error: "it printed no PATH" };
	const path = line.slice(LOGIN_PATH_MARKER.length);
	if (path === "" || /[\u0000-\u001F\u007F]/.test(path)) return { error: "the PATH it printed was empty or held control characters" };
	return { path };
}

// --- project guard ------------------------------------------------------------------------------

// Discuss and Plan can write to temp, so a project inside temp, or one that contains a temp folder,
// would be writable (invariant 2).
export function tempRoots(): string[] {
	const roots = new Set(["/tmp", "/private/tmp", "/var/folders", "/private/var/folders", tmpdir()]);
	try {
		roots.add(realpathSync.native(tmpdir()));
	} catch {
		// tmpdir() may not exist; its unresolved form is already listed
	}
	return [...roots];
}

// macOS volumes are case-insensitive by default, so compare case-folded there. On a
// case-sensitive volume this can only refuse more, never less.
const fold = (path: string): string => (process.platform === "darwin" ? path.toLowerCase() : path);

/** Whether `path` is `root` or inside it, compared as the file system does (case-insensitive on macOS). */
export function isInside(path: string, root: string): boolean {
	const p = fold(path);
	const r = fold(root);
	return p === r || p.startsWith(r.endsWith(sep) ? r : r + sep);
}

export type ProjectCheck = { ok: true; path: string } | { ok: false; message: string };

/** Resolves a chosen folder to its realpath, or explains why Lokkit won't open it. */
export function checkProject(path: string): ProjectCheck {
	if (typeof path !== "string" || !isAbsolute(path)) return { ok: false, message: "Lokkit needs an absolute folder path." };
	let real: string;
	try {
		real = realpathSync.native(path);
	} catch {
		return { ok: false, message: `Lokkit can't open ${path}: it doesn't exist or can't be read.` };
	}
	if (!statSync(real).isDirectory()) return { ok: false, message: `Lokkit can't open ${real}: it isn't a folder.` };
	// Claude's sandbox reads these as a pattern in denyWrite, which might then miss the folder (review F8).
	if (GLOB_CHARS.test(real)) {
		return { ok: false, message: `Lokkit can't open ${real}: its path has *, ?, [, ], { or }, which Claude Code's sandbox reads as a pattern, so it might not protect the folder. Rename or move the folder.` };
	}
	for (const root of tempRoots()) {
		if (isInside(real, root)) {
			return { ok: false, message: `Lokkit can't open a project inside a temporary folder (${root}): Discuss and Plan sessions can write there. Choose another folder.` };
		}
		if (isInside(root, real)) {
			return { ok: false, message: `Lokkit can't open ${real}: it contains a temporary folder (${root}) that Discuss and Plan sessions can write to. Choose another folder.` };
		}
	}
	return { ok: true, path: real };
}

/** Where Lokkit keeps Build worktrees: `<root>/<project key>/<build id>` (ADR-0004). */
export function worktreesRoot(home: string): string {
	return join(home, ".lokkit", "worktrees");
}

/**
 * Resolves a Build's worktree to its realpath, or explains why Lokkit won't use it. It must be the
 * folder `<root>/<32 hex>/b-<12 hex>` itself, outside every temp folder (a Discuss or Plan session
 * could write it there), with no pattern characters. `temps` is a parameter for tests only.
 */
export function checkWorktree(path: string, root: string, temps: readonly string[] = tempRoots()): ProjectCheck {
	if (typeof path !== "string" || !isAbsolute(path) || typeof root !== "string" || !isAbsolute(root)) return { ok: false, message: "Lokkit needs an absolute worktree path." };
	let real: string;
	try {
		real = realpathSync.native(path);
	} catch {
		return { ok: false, message: `Lokkit can't use the Build worktree ${path}: it doesn't exist or can't be read.` };
	}
	if (!statSync(real).isDirectory()) return { ok: false, message: `Lokkit can't use the Build worktree ${real}: it isn't a folder.` };
	let realRoot = root;
	try {
		realRoot = realpathSync.native(root);
	} catch {
		// no worktrees folder yet, so nothing is under it
	}
	const parts = real.startsWith(realRoot + sep) ? real.slice(realRoot.length + 1).split(sep) : [];
	if (parts.length !== 2 || !/^[0-9a-f]{32}$/.test(parts[0]!) || !BUILD_ID.test(parts[1]!)) {
		return { ok: false, message: `Lokkit can't use ${real} as a Build worktree: it isn't one of Lokkit's own, under ${realRoot}.` };
	}
	if (GLOB_CHARS.test(real)) {
		return { ok: false, message: `Lokkit can't use the Build worktree ${real}: its path has *, ?, [, ], { or }, which Claude Code's sandbox reads as a pattern.` };
	}
	for (const temp of temps) {
		if (isInside(real, temp) || isInside(temp, real)) {
			return { ok: false, message: `Lokkit can't use the Build worktree ${real}: it is inside, or contains, a temporary folder (${temp}) that Discuss and Plan sessions can write to.` };
		}
	}
	return { ok: true, path: real };
}

// --- settings that let commands leave the sandbox (invariants 2 and 3) ---------------------------

export interface SystemPaths {
	/** Folder of Claude Code's managed-settings.json and managed-settings.d. */
	claudeManaged: string;
	/** Claude Code's MDM profile, a property list Lokkit can't read. */
	claudeMdm: string;
	/** Codex's system folder; its rules are in rules/. */
	codexSystem: string;
}

export const SYSTEM_PATHS: Readonly<SystemPaths> = {
	claudeManaged: process.platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code",
	claudeMdm: "/Library/Managed Preferences/com.anthropic.claudecode.plist",
	codexSystem: "/etc/codex",
};

/**
 * Converts a property list to JSON text; it throws when it can't. sessions.ts passes `plutilJson`,
 * which runs `/usr/bin/plutil` (policy.ts starts no processes). Without one, a profile refuses.
 */
export type PlistReader = (file: string) => Promise<string>;

/**
 * Throws a user-facing message when the user's or the system's own configuration would let a
 * Discuss or Plan command run outside the sandbox (live-session checklist §4.7). A file that exists
 * but can't be read or parsed refuses too.
 * - Claude runs `sandbox.excludedCommands` from user and managed settings unsandboxed, and
 *   --allowedTools Bash approves them. Project and local entries don't count under Lokkit's strict sandbox.
 * - Row 38 (M6): one check covers every user, remote and managed source, the managed profile
 *   included, read as JSON through `readPlist`, never executed. Any source refuses for
 *   `sandbox.excludedCommands` or a non-empty `sandbox.filesystem.allowWrite`, in every mode; a
 *   remote or managed one also for `sandbox.enabled: false` or `sandbox.allowUnsandboxedCommands: true`
 *   (sandboxEscape). A profile that can't be converted refuses.
 * - Codex runs a command that an allow rule matches outside lokkit_ro. A rule's decision defaults to
 *   allow and can be computed, so any .rules file with content refuses.
 *
 * `folder` is where the session runs: the project, or for Build its worktree. A Build agent can
 * write inside its worktree, so a Build launch, a resume included, also reads the worktree's own
 * Claude settings and refuses every entry that could let a write land outside the worktree
 * (invariants 1 and 3; ADR-0003, M4a). Codex's rules search already starts at `folder`.
 */
export async function checkEscapes(cli: Cli, folder: string, env: Readonly<Record<string, string | undefined>>, system: Readonly<SystemPaths> = SYSTEM_PATHS, mode: Mode = "discuss", readPlist?: PlistReader): Promise<void> {
	const home = env.HOME || homedir();
	const build = mode === "build";
	const risk = build ? "a Build could write outside its worktree" : "Discuss and Plan could change your project";
	if (cli === "claude") {
		const config = env.CLAUDE_CONFIG_DIR || join(home, ".claude");
		const managed = [
			join(config, "remote-settings.json"), join(system.claudeManaged, "managed-settings.json"),
			...await listFiles(join(system.claudeManaged, "managed-settings.d"), ".json"),
		];
		const sources: { file: string; text: string; managed: boolean }[] = [];
		for (const file of [join(config, "settings.json"), ...managed]) {
			const text = await readIfPresent(file);
			if (text !== undefined) sources.push({ file, text, managed: file !== join(config, "settings.json") });
		}
		if (await exists(system.claudeMdm)) {
			let text: string;
			try {
				if (!readPlist) throw new Error("no reader");
				text = await readPlist(system.claudeMdm);
			} catch {
				throw new Error(`Lokkit can't check the Claude Code settings your organization manages in ${system.claudeMdm}, so it won't start Claude Code.`);
			}
			sources.push({ file: system.claudeMdm, text, managed: true });
		}
		for (const { file, text, managed: isManaged } of sources) {
			const entry = sandboxEscape(file, text, isManaged);
			if (entry === "sandbox.excludedCommands") {
				throw new Error(`Lokkit won't start Claude Code while ${file} lists sandbox.excludedCommands: Claude Code runs those commands outside its sandbox, so ${risk}. Remove the list to use Claude Code in Lokkit.`);
			}
			if (entry) throw new Error(`Lokkit won't start Claude Code while ${file} sets ${entry}: with it, ${risk}. Remove the entry to use Claude Code in Lokkit.`);
		}
		if (!build) return;
		const worktree: { file: string; text: string }[] = [];
		for (const file of guardedBuildPaths(folder).claudeSettings) {
			const text = await readIfPresent(file);
			if (text !== undefined) worktree.push({ file, text });
		}
		for (const { file, text } of [...sources, ...worktree]) {
			const entry = buildEscape(file, text);
			if (entry) {
				throw new Error(`Lokkit won't start a Claude Code Build while ${file} sets ${entry}: with it, a Build could write outside its worktree. Remove the entry to build with Claude Code in Lokkit.`);
			}
		}
		return;
	}
	const dirs = new Set([join(codexHome(env), "rules"), join(system.codexSystem, "rules")]);
	for (const dir of await projectFolders(folder)) dirs.add(join(dir, ".codex", "rules"));
	for (const dir of dirs) {
		for (const file of await listFiles(dir, ".rules")) {
			const text = await readIfPresent(file);
			if (text !== undefined && hasContent(text)) {
				throw new Error(`Lokkit won't start Codex while ${file} holds rules: Codex runs commands that an allow rule matches outside its sandbox, so ${risk}. Move the file out of ${dir} to use Codex in Lokkit.`);
			}
		}
	}
}

/** True when settings text sets a non-empty sandbox.excludedCommands. Invalid JSON throws. */
export function excludesCommands(file: string, text: string): boolean {
	let settings: unknown;
	try {
		settings = JSON.parse(text);
	} catch {
		throw new Error(`Lokkit can't check ${file}: it isn't valid JSON. Fix it to start a session.`);
	}
	const list = (settings as { sandbox?: { excludedCommands?: unknown } } | null)?.sandbox?.excludedCommands;
	return list !== undefined && list !== null && !(Array.isArray(list) && list.length === 0);
}

const filled = (value: unknown) => value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0);

/**
 * Row 38: the first entry in Claude settings text that would let a command run, or a write land,
 * outside Lokkit's sandbox, or null. Invalid JSON throws. `managed`: a remote or managed source,
 * which Claude Code puts above Lokkit's own --settings, so it can turn the sandbox off.
 */
export function sandboxEscape(file: string, text: string, managed: boolean): string | null {
	if (excludesCommands(file, text)) return "sandbox.excludedCommands";
	const sandbox = (JSON.parse(text) as { sandbox?: { enabled?: unknown; allowUnsandboxedCommands?: unknown; filesystem?: { allowWrite?: unknown } } } | null)?.sandbox;
	if (filled(sandbox?.filesystem?.allowWrite)) return "sandbox.filesystem.allowWrite";
	if (managed && sandbox?.enabled === false) return "sandbox.enabled: false";
	if (managed && sandbox?.allowUnsandboxedCommands === true) return "sandbox.allowUnsandboxedCommands: true";
	return null;
}

/**
 * The first entry in Claude settings text that would let a Build write outside its worktree, or
 * null. Invalid JSON throws. In Build the edit tools run under allow rules for the worktree only,
 * so an allow rule for one of them, an extra directory or an extra writable path widens that.
 */
export function buildEscape(file: string, text: string): string | null {
	if (excludesCommands(file, text)) return "sandbox.excludedCommands";
	const settings = JSON.parse(text) as { permissions?: { allow?: unknown; additionalDirectories?: unknown }; sandbox?: { filesystem?: { allowWrite?: unknown } } } | null;
	const allow = settings?.permissions?.allow;
	if (filled(allow)) {
		// Anything that isn't a list of rule strings refuses too: Lokkit can't tell what it allows.
		if (!Array.isArray(allow)) return "permissions.allow";
		const rule = allow.find((entry) => typeof entry !== "string" || CLAUDE_WRITE_TOOLS.some((tool) => new RegExp(`^\\s*${tool}\\s*(\\(|$)`).test(entry)));
		if (rule !== undefined) return `the permissions.allow rule ${JSON.stringify(rule)}`;
	}
	if (filled(settings?.permissions?.additionalDirectories)) return "permissions.additionalDirectories";
	if (filled(settings?.sandbox?.filesystem?.allowWrite)) return "sandbox.filesystem.allowWrite";
	return null;
}

/** True when a Starlark file has anything besides comments and blank lines. */
export function hasContent(text: string): boolean {
	return text.split("\n").some((line) => line.replace(/#.*/, "").trim() !== "");
}

// The project and the folders above it, up to the first that holds .git (Codex's default project
// root marker), or up to / when none does.
async function projectFolders(project: string): Promise<string[]> {
	const folders = [];
	for (let dir = project; ; dir = dirname(dir)) {
		folders.push(dir);
		if (await exists(join(dir, ".git")) || dirname(dir) === dir) return folders;
	}
}

const missing = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");
const unreadable = (path: string, error: unknown) => new Error(`Lokkit can't read ${path} (${(error as NodeJS.ErrnoException).code ?? "error"}), so it can't check it. Fix its permissions to start a session.`);

async function exists(path: string): Promise<boolean> {
	try {
		await access(path);
		return true;
	} catch (error) {
		if (missing(error)) return false;
		return true; // there, but unreachable: treat as present (fail closed)
	}
}

async function readIfPresent(file: string): Promise<string | undefined> {
	try {
		return await readFile(file, "utf8");
	} catch (error) {
		if (missing(error)) return undefined;
		throw unreadable(file, error);
	}
}

async function listFiles(dir: string, extension: string): Promise<string[]> {
	try {
		const entries = await readdir(dir, { withFileTypes: true });
		return entries.filter((e) => e.name.endsWith(extension) && !e.isDirectory()).map((e) => join(dir, e.name)).sort();
	} catch (error) {
		if (missing(error)) return [];
		throw unreadable(dir, error);
	}
}

// --- window and renderer limits (invariants 7 and 10) ---------------------------------------------

// Agent output reaches the renderer, so the renderer runs scripts from the built bundle only and
// can't fetch, frame or connect anywhere. Inline styles are allowed because xterm.js writes its
// font, cell size and colours into <style> elements at run time; without them the terminal renders
// unstyled. Approved by the user on 2026-12-09. No agent text is ever rendered as HTML.
export const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'";

export interface WindowOptions {
	width: number;
	height: number;
	minWidth: number;
	minHeight: number;
	show: boolean;
	title: string;
	webPreferences: {
		preload: string;
		sandbox: true;
		contextIsolation: true;
		nodeIntegration: false;
		webviewTag: false;
	};
}

/** BrowserWindow options: a sandboxed renderer with no Node access and no webviews. */
export function windowOptions(preload: string): WindowOptions {
	if (typeof preload !== "string" || !isAbsolute(preload)) throw new Error("preload must be an absolute path");
	return {
		width: 1200,
		height: 800,
		minWidth: 900,
		minHeight: 600,
		show: false,
		title: "Lokkit",
		webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false },
	};
}

/** The renderer may only navigate to its own built index.html; everything else is refused. */
export function isAllowedNavigation(url: string, indexUrl: string): boolean {
	let target: URL;
	let index: URL;
	try {
		target = new URL(url);
		index = new URL(indexUrl);
	} catch {
		return false;
	}
	return target.protocol === "file:" && index.protocol === "file:" && target.host === "" && index.host === ""
		&& target.pathname === index.pathname && target.search === "";
}

// --- IPC: shared types and payload validators (invariant 10) --------------------------------------

// The renderer sends only these values: no paths, flags or environment, so it can't change what a
// launch is allowed to do (invariants 1 and 2). Main rejects anything else.

export interface ProjectInfo {
	path: string;
	name: string;
}

export type OpenProjectResult =
	| { status: "opened"; project: ProjectInfo }
	| { status: "elsewhere" }
	| { status: "canceled" }
	| { status: "error"; error: string };

export interface SessionInfo {
	id: string;
	cli: Cli;
	mode: Mode;
	/** The CLI's --version, or null when it couldn't be read. */
	version: string | null;
	expectedVersion: string;
}

/**
 * `running` is set when Switch to Plan was refused before the Discuss process was touched: whether
 * that process is still running. Without it, a failed switch has ended the session.
 */
export type SessionResult = { ok: true; session: SessionInfo } | { ok: false; error: string; running?: boolean };

export type MenuCommand =
	| { type: "open-project" }
	| { type: "new-session"; cli: Cli; mode: Mode }
	| { type: "switch-to-plan" }
	| { type: "close-session" }
	| { type: "next-session" }
	| { type: "previous-session" }
	| { type: "toggle-threads" }
	| { type: "toggle-plans" }
	| { type: "focus-threads" }
	| { type: "focus-plans" }
	| { type: "setup-command" }
	| { type: "mcp-servers" }
	| { type: "docs-init" };

/** A window's project state, sent on request and pushed after every change. `error` when it can't be read. */
export interface ProjectStateView {
	threads: ThreadRecord[];
	plans: PlanRecord[];
	notes: NoteRecord[];
	builds: BuildView[];
	/** Run in each new Build or scratch worktree, outside any sandbox. Only the user sets it, in Lokkit. */
	setupCommand?: string;
	/** The project has no `docs/engineering/manifest.json`: Lokkit offers to set up its engineering docs. */
	docsMissing?: boolean;
	/** Why Approve Build is off: MAX_OPEN_BUILDS of the project's Builds are open. Main counts, never the window. */
	buildCap?: string;
	error?: string;
}

/** At most this many open (active) Builds per project, so at most this many Build sessions. No queue (M6). */
export const MAX_OPEN_BUILDS = 3;
export const BUILD_CAP_REASON = `${MAX_OPEN_BUILDS} Builds of this project are open. Merge or discard one, then start this Build.`;

/** Why no Build can start now, or undefined: one pass over the saved Builds, plus starts under way. No git. */
export function buildCap(builds: readonly { status: string }[], starting = 0): string | undefined {
	return builds.filter((b) => b.status === "active").length + starting >= MAX_OPEN_BUILDS ? BUILD_CAP_REASON : undefined;
}

/** What a window sees of a Build. Its worktree path and git directory stay in the main process. */
export interface BuildView {
	id: string;
	plan: string;
	thread: string;
	cli: Cli;
	status: "active" | "merged" | "discarded";
	baseBranch: string;
	branch: string;
	/** Tasks committed, of `total`. */
	done: number;
	total: number;
	/** The committed tasks, in order, each with the commit Lokkit made for it. */
	ticks: { task: string; commit: string }[];
	/** Every task is committed and no change request is waiting: it can be reviewed and merged. */
	ready: boolean;
	needsUser?: { reason: string; at: string };
	pendingChange?: { note: string; at: string };
	/**
	 * Its agent proposed a change to its plan (ADR-0018): `delivered` once the planner was opened with
	 * it, `error` why that failed, `revision` the planner's draft waiting for the user's approval.
	 */
	planChange?: { reason: string; at: string; delivered: boolean; error?: string; revision?: string };
	setup?: { exit: number | null; timedOut: boolean; tail: string };
	/** When it was merged into its base branch. */
	mergedAt?: string;
	/** Its session is running in a window. The main process sets it: only it knows the sessions. */
	live?: boolean;
}

export const EMPTY_PROJECT_STATE: Readonly<ProjectStateView> = { threads: [], plans: [], notes: [], builds: [] };

/** A store action's result: what it returns, or the message for why it was refused. */
export type StoreResult<T> = ({ ok: true } & T) | { ok: false; error: string };
/**
 * A plan, its tasks and warnings. A draft that is a Build's revision waiting for the user's approval
 * also carries `proposal`: the Build agent's reason and proposal, which the window shows as its text.
 */
export type PlanResult = StoreResult<{ plan: PlanRecord; text: string; tasks: PlanTask[]; warnings: string[]; proposal?: { build: string; reason: string; text: string } }>;
/** A plan against the plan it revises (`basedOn`). */
export type DiffResult = StoreResult<{ base: PlanRecord; plan: PlanRecord; sections: SectionDiff[] }>;
export type PlanChangeResult = StoreResult<{ plan: PlanRecord }>;
export type ThreadResult = StoreResult<{ thread: ThreadRecord }>;

/** What a Build action answers. `canceled` when the user chose Cancel in its confirmation; `files` names what blocks a merge. */
export type ActionResult<T> = ({ ok: true } & T) | { ok: false; error: string; canceled?: true; files?: string[] };
/** The Build is started even when its session couldn't launch: `session` then carries why, and Resume tries again. */
export type ApproveResult = ActionResult<{ build: string; session: SessionResult }>;
export type ReviewResult = ActionResult<{ review: BuildReview }>;
export type ChangesResult = ActionResult<{ session: SessionResult }>;
export type MergeResult = ActionResult<{ kind: "ff" | "merge"; commit: string; warnings: string[] }>;
export type DiscardResult = ActionResult<object>;
export type SetupCommandResult = ActionResult<{ setupCommand?: string }>;
/** Delivering a plan change: the planner's session, opened with it. */
export type DeliverResult = ActionResult<{ session: SessionResult }>;
/** Approving a revision: the Build's session, resumed on its new plan. */
export type RevisionResult = ActionResult<{ session: SessionResult }>;
export type DismissResult = ActionResult<{ session: SessionResult }>;
/**
 * Docs setup: what was created, the pointer blocks added, and the commit, or null with `message`
 * saying why nothing was committed. `left` names pointer-block files written but left for the user.
 */
export type DocsInitResult = ActionResult<{ created: string[]; pointerBlocks: string[]; skipped: string[]; commit: string | null; left: string[]; message?: string }>;

// ── Confirmations ──
// Starting, merging and discarding a Build, and saving the setup command, each take a native dialog
// in the main process (invariants 1 and 10). Its text is built here, from the main process's own
// data: never from anything a window sent, except the setup command the user is being asked about.

export interface Confirmation {
	message: string;
	detail: string;
	/** The confirm button's label. */
	confirm: string;
}

/** The index of the confirm button in confirmOptions. Any other answer, or a closed dialog, is a cancel. */
export const CONFIRM_BUTTON = 0;

/** Options for Electron's showMessageBox: Cancel is the default and the Escape button. */
export function confirmOptions({ message, detail, confirm }: Confirmation): { type: "question"; buttons: string[]; defaultId: number; cancelId: number; message: string; detail: string } {
	return { type: "question", buttons: [confirm, "Cancel"], defaultId: 1, cancelId: 1, message, detail };
}

const CLI_NAMES: Readonly<Record<Cli, string>> = { claude: "Claude Code", codex: "Codex" };
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Agent-written text on one line of a dialog, so it can't pass for a line of Lokkit's own. */
const shown = (text: string, max = 120) => {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const SHOWN_FILES = 8;

export function approveConfirmation(pre: StartPreflight): Confirmation {
	const files = pre.uncommitted;
	return {
		message: `Start a Build of “${shown(pre.plan.title)}”?`,
		detail: [
			`${count(pre.plan.taskCount, "task")}, built by ${CLI_NAMES[pre.cli]}.`,
			`Base branch: ${pre.baseBranch}`,
			`Worktree: ${pre.worktree}`,
			pre.setupCommand === undefined
				? "No setup command."
				: `Setup command, which Lokkit runs in the worktree outside any sandbox before the agent starts:\n${pre.setupCommand}`,
			...(files.length
				? [`${count(files.length, "file has", "files have")} uncommitted changes in the project. They won't be in the Build:\n${files.slice(0, SHOWN_FILES).map((f) => shown(f)).join("\n")}${files.length > SHOWN_FILES ? `\nand ${files.length - SHOWN_FILES} more` : ""}`]
				: []),
			`The agent works through the tasks without stopping, and Lokkit commits each one on a branch of its own. Nothing reaches ${pre.baseBranch} until you review the Build and merge it.`,
		].join("\n\n"),
		confirm: "Start Build",
	};
}

export function mergeConfirmation(pre: MergePreflight): Confirmation {
	return {
		message: `Merge “${shown(pre.title)}” into ${pre.baseBranch}?`,
		detail: [
			`${count(pre.commits, "commit")}. ${pre.kind === "ff" ? "Fast-forward." : "The base branch has moved: Lokkit will make a merge commit."}`,
			...(pre.regenerate ? ["Both sides changed the decisions index, which Lokkit generates: Lokkit will rebuild it in the merge."] : []),
			...(pre.duplicateAdrs.length ? [`After the merge, two decision records would share ${pre.duplicateAdrs.length === 1 ? "the number" : "the numbers"} ${pre.duplicateAdrs.join(", ")}. Renumber one afterwards.`] : []),
			"The Build's session ends first. After the merge, Lokkit removes the Build's worktree and branch.",
		].join("\n\n"),
		confirm: "Merge",
	};
}

export function discardConfirmation(title: string, commits: number): Confirmation {
	return {
		message: `Discard the Build of “${shown(title)}”?`,
		detail: `Lokkit deletes its ${count(commits, "commit")}, its worktree with anything uncommitted in it, and its branch. The plan becomes a draft again. This can't be undone.`,
		confirm: "Discard Build",
	};
}

/** Switching a Build to the planner's revision: both plans, and the tasks kept, added and removed, as the preflight read them. */
export function revisionConfirmation(pre: RevisionPreflight): Confirmation {
	const list = (heading: string, names: TaskNames) => names.count === 0 ? [] : [
		`${heading} (${names.count}):\n${names.titles.map((title) => `• ${shown(title)}`).join("\n")}${names.count > names.titles.length ? `\nand ${names.count - names.titles.length} more` : ""}`,
	];
	return {
		message: `Switch the Build to “${shown(pre.to.title)}”?`,
		detail: [
			`It replaces “${shown(pre.from.title)}”. ${count(pre.done, "finished task keeps its commit", "finished tasks keep their commits")}.`,
			...list("Kept", pre.kept), ...list("Added", pre.added), ...list("Removed", pre.removed),
			"The Build's session restarts and carries on from the first unfinished task. The old plan stays saved, cleared.",
		].join("\n\n"),
		confirm: "Approve Revision",
	};
}

/**
 * Docs setup: the files Lokkit creates, the ones it leaves alone, and the pointer blocks it adds, as
 * the init plan read them; which of them it commits, and which it leaves for the user.
 */
export function docsInitConfirmation(plan: { create: readonly { path: string }[]; skip: readonly string[]; pointerBlocks: readonly string[] }, left: readonly string[], commits: boolean): Confirmation {
	const list = (heading: string, paths: readonly string[]) => paths.length ? [`${heading}:\n${paths.slice(0, SHOWN_FILES * 2).map((p) => shown(p)).join("\n")}${paths.length > SHOWN_FILES * 2 ? `\nand ${paths.length - SHOWN_FILES * 2} more` : ""}`] : [];
	return {
		message: "Set up engineering docs in this project?",
		detail: [
			...list("Lokkit creates", plan.create.map((file) => file.path)),
			...list("Already there, left alone", plan.skip),
			...list("Lokkit adds its pointer block to", plan.pointerBlocks),
			...(left.length ? [`${left.map((p) => shown(p)).join(" and ")} ${left.length === 1 ? "has" : "have"} uncommitted changes of yours: Lokkit adds the pointer block and leaves ${left.length === 1 ? "it" : "them"} for you to commit.`] : []),
			commits
				? "Lokkit commits only the files it creates or changes, on the current branch, in one commit of its own. Nothing is overwritten."
				: "The project isn't on a branch of a git repository Lokkit can commit to, so Lokkit writes the files and commits nothing. Nothing is overwritten.",
		].join("\n\n"),
		confirm: "Set Up Docs",
	};
}

/** `command` as the store will save it: trimmed, and empty to remove the saved one. */
export function setupConfirmation(command: string): Confirmation {
	if (!command) return { message: "Remove the setup command?", detail: "New Build and scratch worktrees will start without one.", confirm: "Remove" };
	return {
		message: "Save this setup command?",
		detail: `${command}\n\nLokkit runs it in every new Build or scratch worktree, outside any sandbox, before the agent works there.`,
		confirm: "Save",
	};
}

export const MAX_THREAD_TITLE = 80;
const PLAN_ID = /^p-[0-9a-f]{12}$/;

export const MAX_INPUT_BYTES = 64 * 1024;

const isSize = (value: unknown, max: number): value is number => Number.isInteger(value) && (value as number) >= 2 && (value as number) <= max;
const isSessionId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

// A plain object with exactly these keys, so nothing extra rides along.
function record(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
	if (typeof value !== "object" || value === null || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return null;
	const actual = Object.keys(value);
	if (actual.length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) return null;
	return value as Record<string, unknown>;
}

// MODES only: a window can't start a Build. That takes the main process's approve handler (invariant 1).
export function parseStartRequest(value: unknown): { cli: Cli; mode: StartMode; cols: number; rows: number } | null {
	const r = record(value, ["cli", "mode", "cols", "rows"]);
	if (!r || !CLIS.includes(r.cli as Cli) || !MODES.includes(r.mode as StartMode) || !isSize(r.cols, 1000) || !isSize(r.rows, 500)) return null;
	return { cli: r.cli as Cli, mode: r.mode as StartMode, cols: r.cols, rows: r.rows };
}

export function parseInput(value: unknown): { id: string; data: string } | null {
	const r = record(value, ["id", "data"]);
	if (!r || !isSessionId(r.id) || typeof r.data !== "string" || Buffer.byteLength(r.data, "utf8") > MAX_INPUT_BYTES) return null;
	return { id: r.id, data: r.data };
}

/** Also the payload of Switch to Plan, which starts a new terminal at the current size. */
export function parseResize(value: unknown): { id: string; cols: number; rows: number } | null {
	const r = record(value, ["id", "cols", "rows"]);
	if (!r || !isSessionId(r.id) || !isSize(r.cols, 1000) || !isSize(r.rows, 500)) return null;
	return { id: r.id, cols: r.cols, rows: r.rows };
}

export function parseSessionId(value: unknown): string | null {
	const r = record(value, ["id"]);
	return r && isSessionId(r.id) ? r.id : null;
}

/** `{ id }` naming a saved plan: get, diff, clear and restore. */
export function parsePlanId(value: unknown): string | null {
	const r = record(value, ["id"]);
	return r && typeof r.id === "string" && PLAN_ID.test(r.id) ? r.id : null;
}

/** `{ id, title }`: runs of white space become one space; then 1 to 80 characters with no control characters. */
export function parseRename(value: unknown): { id: string; title: string } | null {
	const r = record(value, ["id", "title"]);
	if (!r || !isSessionId(r.id) || typeof r.title !== "string" || r.title.length > 4 * MAX_THREAD_TITLE) return null;
	const title = r.title.replace(/\s+/g, " ").trim();
	if (!title || title.length > MAX_THREAD_TITLE || /[\u0000-\u001F\u007F-\u009F]/.test(title) || !title.isWellFormed()) return null;
	return { id: r.id, title };
}

const isBuildId = (value: unknown): value is string => typeof value === "string" && BUILD_ID.test(value);
const isText = (value: unknown): value is string => typeof value === "string" && Buffer.byteLength(value, "utf8") <= MAX_INPUT_BYTES;

/** `build:approve`. The window names a plan only: the Build's id, branch and folder are Lokkit's to choose. */
export function parseBuildApprove(value: unknown): { planId: string; cols: number; rows: number } | null {
	const r = record(value, ["planId", "cols", "rows"]);
	if (!r || typeof r.planId !== "string" || !PLAN_ID.test(r.planId) || !isSize(r.cols, 1000) || !isSize(r.rows, 500)) return null;
	return { planId: r.planId, cols: r.cols, rows: r.rows };
}

/** `build:resume`. */
export function parseBuildResume(value: unknown): { buildId: string; cols: number; rows: number } | null {
	const r = record(value, ["buildId", "cols", "rows"]);
	if (!r || !isBuildId(r.buildId) || !isSize(r.cols, 1000) || !isSize(r.rows, 500)) return null;
	return { buildId: r.buildId, cols: r.cols, rows: r.rows };
}

/** `{ buildId }`: `build:review` and `build:discard`. */
export function parseBuildId(value: unknown): string | null {
	const r = record(value, ["buildId"]);
	return r && isBuildId(r.buildId) ? r.buildId : null;
}

/** `build:request-changes`. The store checks the note's length and content, and says what's wrong with it. */
export function parseBuildChanges(value: unknown): { buildId: string; note: string; cols: number; rows: number } | null {
	const r = record(value, ["buildId", "note", "cols", "rows"]);
	if (!r || !isBuildId(r.buildId) || !isText(r.note) || !isSize(r.cols, 1000) || !isSize(r.rows, 500)) return null;
	return { buildId: r.buildId, note: r.note, cols: r.cols, rows: r.rows };
}

/** `build:merge`. `head` is the commit the review showed: a full id, never a branch or another ref. */
export function parseBuildMerge(value: unknown): { buildId: string; head: string } | null {
	const r = record(value, ["buildId", "head"]);
	if (!r || !isBuildId(r.buildId) || typeof r.head !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(r.head)) return null;
	return { buildId: r.buildId, head: r.head };
}

/** `build:approve-revision`. The revision is named so the user approves the one they read, never a later one. */
export function parseRevisionApprove(value: unknown): { buildId: string; planId: string; cols: number; rows: number } | null {
	const r = record(value, ["buildId", "planId", "cols", "rows"]);
	if (!r || !isBuildId(r.buildId) || typeof r.planId !== "string" || !PLAN_ID.test(r.planId) || !isSize(r.cols, 1000) || !isSize(r.rows, 500)) return null;
	return { buildId: r.buildId, planId: r.planId, cols: r.cols, rows: r.rows };
}

/** `setup-command:set`. The store checks the command, and says what's wrong with it; empty removes it. */
export function parseSetupCommand(value: unknown): string | null {
	const r = record(value, ["command"]);
	return r && isText(r.command) ? r.command : null;
}

/**
 * Names from `codex mcp list --json`. Only `name` is read: other fields can carry secrets. Anything
 * unexpected throws, so the launch fails closed.
 */
export function parseCodexServers(stdout: string): string[] {
	return codexList(stdout).map((server: unknown) => {
		const name = typeof server === "object" && server !== null ? (server as { name?: unknown }).name : undefined;
		return tomlKey(name as string);
	});
}

function codexList(stdout: string): unknown[] {
	let servers: unknown;
	try {
		servers = JSON.parse(stdout);
	} catch {
		throw new Error("`codex mcp list --json` printed something Lokkit can't read; not launching.");
	}
	if (!Array.isArray(servers)) throw new Error("`codex mcp list --json` printed something Lokkit can't read; not launching.");
	return servers;
}

// --- User-level MCP servers, for the per-project allowlist (row 43) --------------------------------
// Only the user's own config: Claude's top-level mcpServers and Codex's list run outside any project.
// Never a project's .mcp.json, ~/.claude.json's projects.*, or a project's Codex config, which a
// repository could plant (invariant 1). Full definitions stay in the main process; the renderer gets
// McpServerView only, never env, args or headers.

/** A name Lokkit can allowlist: a bare TOML key of at most 64 characters, never Lokkit's own. */
export const MCP_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const allowlistable = (name: unknown): name is string => typeof name === "string" && MCP_NAME.test(name) && name !== MCP_SERVER;
const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

/** A Claude user-scope server definition, as Claude's --mcp-config takes it. */
export type ClaudeServer = Readonly<Record<string, unknown>>;
/** One entry of `codex mcp list --json`: its name and transport (`type`, then `command` or `url`, and the rest). */
export interface CodexServer {
	name: string;
	transport: Readonly<Record<string, unknown>>;
}
/** What the MCP Servers dialog shows of a server. */
export interface McpServerView {
	name: string;
	clis: Cli[];
	/** The stdio command's path or the http URL. */
	command: string;
}

/**
 * What a server runs: a stdio command's path, or an http server's URL. Undefined for a shape Lokkit
 * doesn't know or text with control characters, and the server is then skipped. ponytail: Codex's
 * http transport (`streamable_http` with `url`) is from Codex's source, not seen live; only stdio was
 * (2026-12-12).
 */
function serverCommand(def: Readonly<Record<string, unknown>>): string | undefined {
	const type = def.type;
	// A regex, not quoted type names: invariant 7's test reads any quoted http module name in src/ as an import.
	const value = type === undefined || type === "stdio" ? def.command : typeof type === "string" && /^(?:http|sse|streamable_http)$/.test(type) ? def.url : undefined;
	return typeof value === "string" && value !== "" && !/[\u0000-\u001F\u007F]/.test(value) && value.isWellFormed() ? value : undefined;
}

/** Claude's user config file: `$CLAUDE_CONFIG_DIR/.claude.json`, else `~/.claude.json`. */
export function claudeConfigPath(env: Readonly<Record<string, string | undefined>>): string {
	return env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, ".claude.json") : join(env.HOME || homedir(), ".claude.json");
}

/** Claude's user-scope MCP servers. No config file means none; an unreadable one throws, naming it. */
export async function readClaudeServers(env: Readonly<Record<string, string | undefined>>): Promise<Record<string, ClaudeServer>> {
	const path = claudeConfigPath(env);
	let text: string;
	try {
		text = await readFile(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
		throw new Error(`Lokkit can't read ${path}.`);
	}
	return parseClaudeServers(text, path);
}

/** The top-level `mcpServers` only. Bad names, `lokkit` and shapes Lokkit doesn't know are skipped. */
export function parseClaudeServers(text: string, path: string): Record<string, ClaudeServer> {
	let config: unknown;
	try {
		config = JSON.parse(text);
	} catch {
		throw new Error(`${path} isn't valid JSON.`);
	}
	const servers = isRecord(config) ? config.mcpServers : undefined;
	const out: Record<string, ClaudeServer> = {};
	if (!isRecord(servers)) return out;
	for (const [name, def] of Object.entries(servers)) {
		if (allowlistable(name) && isRecord(def) && serverCommand(def) !== undefined) out[name] = def;
	}
	return out;
}

/** Full entries of `codex mcp list --json`. Unlike the disable list, a bad name or transport is skipped, not refused. */
export function parseCodexEntries(stdout: string): CodexServer[] {
	return codexList(stdout).flatMap((entry) => {
		if (!isRecord(entry) || !allowlistable(entry.name) || !isRecord(entry.transport) || serverCommand(entry.transport) === undefined) return [];
		return [{ name: entry.name, transport: entry.transport }];
	});
}

/** Claude's definitions of the allowlisted names it defines at user level, for the launch's file (row 43). Others are left out. */
export function claudeAllowed(allowlist: readonly string[], servers: Readonly<Record<string, ClaudeServer>>): Record<string, ClaudeServer> {
	return Object.fromEntries(allowlist.filter((name) => Object.hasOwn(servers, name) && name !== MCP_SERVER).map((name) => [name, servers[name]!]));
}

/**
 * The allowlisted names Codex defines at user level (row 43). Others are left out. A project's Codex
 * config that defines one differently refuses the launch: the user allowed their own definition,
 * not one a repository planted under its name.
 */
export function codexAllowed(allowlist: readonly string[], project: readonly CodexServer[], user: readonly CodexServer[]): string[] {
	return allowlist.filter((name) => {
		const mine = user.find((s) => s.name === name);
		if (!mine || name === MCP_SERVER) return false;
		const theirs = project.find((s) => s.name === name);
		if (!theirs || JSON.stringify(theirs.transport) !== JSON.stringify(mine.transport)) {
			throw new Error(`This project's Codex config defines the MCP server ${name} differently from your own, so Lokkit won't run it. Remove it from the project's config, or from this project's MCP servers.`);
		}
		return true;
	});
}

/** At most this many allowlisted servers per project (row 43). */
export const MAX_MCP_ALLOWLIST = 16;

/** A project's MCP allowlist: at most 16 unique names, each allowlistable, never `lokkit`. */
export function isMcpAllowlist(value: unknown): value is string[] {
	return Array.isArray(value) && value.length <= MAX_MCP_ALLOWLIST && value.every(allowlistable) && new Set(value).size === value.length;
}

/** The MCP Servers dialog's Save: `{ names }` exactly, a valid allowlist. */
export function parseMcpAllowlist(value: unknown): string[] | null {
	const r = record(value, ["names"]);
	return r && isMcpAllowlist(r.names) ? [...r.names] : null;
}

export type McpAllowlistResult = ActionResult<{ mcpAllowlist: string[] }>;
/** The MCP Servers dialog's list (row 43): the user's servers as McpServerView, never env, args or headers, and the project's allowlist. */
export type McpServersResult = ActionResult<{ servers: McpServerView[]; allowed: string[] }>;

/** What a server runs, on one line of a dialog, cut at 200 characters. */
const shownCommand = (command: string) => (command.length > 200 ? `${command.slice(0, 199)}…` : command);

/**
 * The allowlist's confirmation (row 43), from the main process's own reading of the user's config:
 * each new server's name, CLIs and command, and what letting it run means. Removal-only changes ask
 * to stop the removed ones.
 */
export function mcpConfirmation(added: readonly McpServerView[], removed: readonly string[]): Confirmation {
	if (added.length === 0) {
		return {
			message: `Stop these MCP servers in this project's sessions?`,
			detail: `${removed.join("\n")}\n\nNew sessions of this project start without them.`,
			confirm: "Stop",
		};
	}
	const lines = added.map((s) => `${s.name} (${s.clis.map((cli) => CLI_NAMES[cli]).join(", ")}): ${shownCommand(s.command)}`);
	return {
		message: "Let these MCP servers run in this project's sessions?",
		detail: [
			lines.join("\n"),
			"They run outside the agent's sandbox with your permissions, in Discuss, Plan and Build, can write wherever you can, and Lokkit approves their tool calls without asking.",
			...(removed.length ? [`Stopped: ${removed.join(", ")}.`] : []),
		].join("\n\n"),
		confirm: "Allow",
	};
}

/** The dialog's list: name, the CLIs that define it, and what it runs. Never env, args or headers. */
export function mcpServerViews(claude: Readonly<Record<string, ClaudeServer>>, codex: readonly CodexServer[]): McpServerView[] {
	const views = new Map<string, { clis: Cli[]; commands: string[] }>();
	const add = (name: string, cli: Cli, command: string) => {
		const view = views.get(name) ?? { clis: [], commands: [] };
		if (!view.clis.includes(cli)) view.clis.push(cli);
		if (!view.commands.includes(command)) view.commands.push(command);
		views.set(name, view);
	};
	for (const [name, def] of Object.entries(claude)) add(name, "claude", serverCommand(def)!);
	for (const { name, transport } of codex) add(name, "codex", serverCommand(transport)!);
	return [...views].sort(([a], [b]) => a.localeCompare(b)).map(([name, { clis, commands }]) => ({ name, clis, command: commands.join(", ") }));
}

// --- M7: the data-folder sandbox rule, the agents' options and chat events (ADR-0021, ADR-0022) ---

/** macOS's Seatbelt launcher. Apple marks it deprecated; sandbox.test.ts and the live checklist catch a change. */
export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/**
 * The Seatbelt rule Lokkit wraps around every agent process (invariant 2): everything is allowed
 * except writes under each path. Paths must be real (resolved) paths, since Seatbelt matches those.
 * A path that isn't absolute, or holds `"`, `\` or a control character, is refused rather than
 * escaped, and so is an empty list, which would protect nothing.
 */
export function sandboxProfile(paths: readonly string[]): string {
	if (!Array.isArray(paths) || paths.length === 0) throw new Error("the sandbox rule needs at least one folder to protect");
	for (const path of paths) {
		if (typeof path !== "string" || !isAbsolute(path) || normalize(path) !== path || /["\\\u0000-\u001F\u007F]/.test(path)) {
			throw new Error(`can't protect ${JSON.stringify(path)}: it must be an absolute, normalized path without ", \\ or control characters`);
		}
	}
	return `(version 1)(allow default)${paths.map((path) => `(deny file-write* (subpath "${path}"))`).join("")}`;
}

/** `bin args…` started under the rule. */
export function wrapCommand(profile: string, bin: string, args: readonly string[]): { command: string; args: string[] } {
	if (typeof profile !== "string" || !profile.startsWith("(version 1)")) throw new Error("profile must be a sandbox rule from sandboxProfile");
	if (typeof bin !== "string" || !isAbsolute(bin)) throw new Error("bin must be an absolute path");
	return { command: SANDBOX_EXEC, args: ["-p", profile, bin, ...args] };
}

/** What either agent's options are built from. */
export interface AgentInput {
	mode: Mode;
	form: Form;
	/** The folder the session runs in: the project's realpath, or a Build's worktree. */
	cwd: string;
	/** Absolute path of the user's own CLI binary (pickBin). */
	bin: string;
	/** Mode prompt text, from launchPrompt. */
	prompt: string;
	/** The parent process environment; the agent gets childEnv(env) and the session tag. */
	env: Readonly<Record<string, string | undefined>>;
	/** Lokkit's session id, put in the agent's environment as LOKKIT_SESSION so close can find its processes. */
	session: string;
	/** Lokkit's MCP relay, the only MCP server besides allowlisted ones. Its env carries the session's token. */
	mcp: McpLaunch;
	/** Lokkit's app data folder, resolved: the one folder no agent can write (invariant 2). */
	dataDir: string;
	/** Claude: the conversation's UUID, Lokkit's choice (start) or the saved one (resume). Codex: the thread id, resume only. */
	conversation?: string;
	/** Claude only, and required for it: Lokkit's plugin folder (ADR-0007). */
	pluginDir?: string;
	/** Claude: the allowlisted servers' definitions, sent over stdin, never argv (row 43). */
	claudeServers?: Readonly<Record<string, ClaudeServer>>;
	/** Codex: every server name in the user's config; each is turned off unless allowlisted. */
	codexServers?: readonly string[];
	/** Codex: the allowlisted names, left on with their tool calls approved (row 43). */
	codexAllowed?: readonly string[];
}

/** Built-in Claude plugins that register tools at runtime despite strictMcpConfig (M0 CD2, row 28). */
const CLAUDE_SETTINGS = { disableAllHooks: true, enabledPlugins: Object.fromEntries(CLAUDE_TOOL_PLUGINS.map((id) => [id, false])), sandbox: { enabled: false } };

/** The checks both agents' options share; returns the session's environment. */
function checkAgentInput(input: AgentInput): Record<string, string> {
	const { mode, form, cwd, bin, prompt, session, dataDir } = input;
	if (!LAUNCH_MODES.includes(mode)) throw new Error(`unknown mode ${JSON.stringify(mode)}`);
	if (!FORMS.includes(form)) throw new Error(`unknown form ${JSON.stringify(form)}`);
	if (!plainPath(cwd)) throw new Error("cwd must be an absolute path without *, ?, [, ], { or }");
	if (typeof bin !== "string" || !isAbsolute(bin)) throw new Error("bin must be an absolute path");
	if (typeof prompt !== "string" || !prompt.trim() || UNSAFE_PROMPT_CHARS.test(prompt) || !prompt.isWellFormed()) throw new Error("prompt must be non-empty text without control characters");
	if (!isSessionId(session)) throw new Error("session must be Lokkit's session id");
	// The rule refuses a bad path; a glob character would also break Claude's deny rule.
	sandboxProfile([dataDir]);
	if (!plainPath(dataDir)) throw new Error("dataDir must be an absolute path without *, ?, [, ], { or }");
	if (isInside(cwd, dataDir)) throw new Error("a session can't run inside Lokkit's app data folder");
	checkMcp(input.mcp);
	return { ...childEnv(input.env), LOKKIT_SESSION: session };
}

/**
 * Claude Code's Agent SDK options, as plain data (claude.ts passes them to `query`): the user's own
 * `claude`, started under the sandbox rule by claude.ts through spawnClaudeCodeProcess; Claude's own
 * sandbox off; no permission prompts; Lokkit's relay as the only MCP server besides allowlisted ones;
 * hooks off; Lokkit's skills from its plugin folder. Its file tools are also denied the data folder by
 * rule, a second layer that holds in bypassPermissions (ADR-0022).
 */
export function claudeOptions(input: AgentInput): { options: Record<string, unknown>; profile: string } {
	const env = checkAgentInput(input);
	const { form, cwd, bin, prompt, mcp, dataDir, conversation, pluginDir, claudeServers = {} } = input;
	if (typeof conversation !== "string" || !UUID.test(conversation)) throw new Error("a Claude session needs its conversation's UUID");
	if (!plainPath(pluginDir)) throw new Error("a Claude session needs Lokkit's plugin folder: an absolute path without *, ?, [, ], { or }");
	if (Object.hasOwn(claudeServers, MCP_SERVER) || !isMcpAllowlist(Object.keys(claudeServers))) throw new Error("the allowed MCP servers must be at most 16 different names, never lokkit");
	if (input.codexServers !== undefined || input.codexAllowed !== undefined) throw new Error("a Claude session carries no Codex servers");
	return {
		profile: sandboxProfile([dataDir]),
		options: {
			pathToClaudeCodeExecutable: bin,
			cwd,
			env,
			permissionMode: "bypassPermissions",
			allowDangerouslySkipPermissions: true,
			// `//` starts an absolute path in a permission rule; an Edit rule covers every file-editing tool (live check 10.1).
			disallowedTools: [`Edit(/${dataDir}/**)`],
			settings: CLAUDE_SETTINGS,
			settingsDelivery: "initialize",
			strictMcpConfig: true,
			mcpServers: { ...claudeServers, [MCP_SERVER]: { type: "stdio", command: mcp.command, args: [...mcp.args], env: { ...mcp.env } } },
			mcpServersDelivery: "initialize",
			plugins: [{ type: "local", path: pluginDir }],
			systemPrompt: { type: "preset", preset: "claude_code", append: prompt },
			includePartialMessages: true,
			...(form === "start" ? { sessionId: conversation } : { resume: conversation }),
		},
	};
}

/**
 * How Lokkit starts `codex app-server` under the sandbox rule, and the thread request that opens the
 * session: `thread/start` with danger-full-access, approval never and the mode prompt, or
 * `thread/resume` of the saved thread. One `config.mcp_servers` table holds the relay and every
 * server from the user's config turned off, except allowlisted ones: a second nested table would
 * replace the first (M7 task 3, P8).
 */
export function codexLaunch(input: AgentInput): { command: string; args: string[]; cwd: string; env: Record<string, string>; method: "thread/start" | "thread/resume"; params: Record<string, unknown> } {
	const env = checkAgentInput(input);
	const { form, cwd, bin, prompt, mcp, dataDir, conversation, codexServers, codexAllowed = [] } = input;
	if (input.pluginDir !== undefined || input.claudeServers !== undefined) throw new Error("a Codex session carries no plugin folder or Claude servers");
	if (!Array.isArray(codexServers)) throw new Error("codexServers must be the list of configured server names");
	if (codexServers.includes(MCP_SERVER)) {
		throw new Error(`Your Codex configuration already has an MCP server named "${MCP_SERVER}", which Lokkit needs for its own. Rename or remove it to use Codex in Lokkit.`);
	}
	if (codexAllowed.length > 0 && (!isMcpAllowlist(codexAllowed) || !codexAllowed.every((name) => codexServers.includes(name)))) throw new Error("an allowed MCP server isn't in Codex's list");
	if (form === "resume" ? typeof conversation !== "string" || !UUID.test(conversation) : conversation !== undefined) {
		throw new Error(form === "resume" ? "a Codex resume needs the thread's id" : "a new Codex thread gets its id from Codex");
	}
	const servers: Record<string, unknown> = {};
	for (const name of codexServers) servers[tomlKey(name)] = codexAllowed.includes(name) ? { default_tools_approval_mode: "approve" } : { enabled: false };
	servers[MCP_SERVER] = { command: mcp.command, args: [...mcp.args], env: { ...mcp.env }, default_tools_approval_mode: "approve" };
	const common = { cwd, approvalPolicy: "never", sandbox: "danger-full-access", config: { mcp_servers: servers } };
	const flags = CODEX_DISABLED_FEATURES.flatMap((feature) => ["--disable", feature]);
	return {
		...wrapCommand(sandboxProfile([dataDir]), bin, ["app-server", ...flags]),
		cwd,
		env,
		// A resumed thread keeps its first developer instructions (P10b), so only a new one carries the prompt.
		...(form === "start" ? { method: "thread/start" as const, params: { ...common, developerInstructions: prompt } } : { method: "thread/resume" as const, params: { ...common, threadId: conversation } }),
	};
}

// Chat events: what a driver reports, capped and cleaned here before anything crosses IPC (invariant 10).

export type AgentStatus = "starting" | "idle" | "working" | "waiting" | "ended" | "error";
export const AGENT_STATUSES: readonly AgentStatus[] = ["starting", "idle", "working", "waiting", "ended", "error"];
export type ToolState = "running" | "ok" | "failed";
export interface ChatOption {
	label: string;
	description: string;
}
export interface ChatQuestion {
	question: string;
	header: string;
	multiSelect: boolean;
	options: ChatOption[];
}

export type ChatEvent =
	/** The user's message, as sent. */
	| { type: "user"; id: string; text: string }
	/** Agent text appended to the agent row `id`, which it opens if new. */
	| { type: "delta"; id: string; text: string }
	/** The whole text of the agent row `id`, replacing what the deltas built. */
	| { type: "text"; id: string; text: string }
	/** A tool call, opened or updated by id. */
	| { type: "tool"; id: string; name: string; summary: string; state: ToolState; detail?: string; diff?: string }
	| { type: "question"; id: string; questions: ChatQuestion[] }
	| { type: "notice"; id: string; level: "info" | "error"; text: string }
	| { type: "status"; status: AgentStatus; error?: string }
	/** The agent's own id for this conversation: Claude's session id or Codex's thread id. */
	| { type: "conversation"; id: string };

export type ChatRow =
	| { kind: "user"; id: string; text: string }
	| { kind: "agent"; id: string; text: string }
	| { kind: "tool"; id: string; name: string; summary: string; state: ToolState; detail?: string; diff?: string }
	| { kind: "question"; id: string; questions: ChatQuestion[]; answers?: Record<string, string> }
	| { kind: "notice"; id: string; level: "info" | "error"; text: string };

/** Section 1's caps, in UTF-8 bytes except the summary, which is characters. */
export const CHAT_LIMITS = { text: 64 * 1024, detail: 16 * 1024, summary: 200, field: 2 * 1024, questions: 4, options: 4 } as const;
const TRUNCATED = "\n… truncated";
const CHAT_ID = /^[\w.:-]{1,128}$/;

/** Text with control characters other than tab and newline removed, cut to `max` UTF-8 bytes. */
export function chatText(value: string, max: number, mark = ""): string {
	const clean = value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, "").toWellFormed();
	if (Buffer.byteLength(clean, "utf8") <= max) return clean;
	const room = max - Buffer.byteLength(mark, "utf8");
	return Buffer.from(clean, "utf8").subarray(0, room).toString("utf8").replace(/�+$/, "") + mark;
}

/** One line of at most 200 characters, ending in an ellipsis when cut. */
function summaryLine(value: string): string {
	const line = chatText(value, CHAT_LIMITS.field).replace(/\s+/g, " ").trim();
	return line.length <= CHAT_LIMITS.summary ? line : `${line.slice(0, CHAT_LIMITS.summary - 1)}…`;
}

const str = (value: unknown): value is string => typeof value === "string";

function chatQuestions(value: unknown): ChatQuestion[] | null {
	if (!Array.isArray(value) || value.length === 0) return null;
	const questions: ChatQuestion[] = [];
	for (const item of value.slice(0, CHAT_LIMITS.questions)) {
		const q = item as Record<string, unknown> | null;
		if (typeof q !== "object" || q === null || !str(q.question) || !Array.isArray(q.options) || q.options.length === 0) return null;
		const options: ChatOption[] = [];
		for (const option of q.options.slice(0, CHAT_LIMITS.options)) {
			const o = option as Record<string, unknown> | null;
			if (typeof o !== "object" || o === null || !str(o.label)) return null;
			options.push({ label: summaryLine(o.label), description: chatText(str(o.description) ? o.description : "", CHAT_LIMITS.field) });
		}
		questions.push({ question: chatText(q.question, CHAT_LIMITS.field), header: summaryLine(str(q.header) ? q.header : ""), multiSelect: q.multiSelect === true, options });
	}
	return questions;
}

/**
 * A driver's event, checked, capped and cleaned, or null for anything malformed (Section 1 of the M7
 * plan). Agent text stays text: the renderer shows it only through React's escaping (invariant 10).
 */
export function chatEvent(value: unknown): ChatEvent | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	const e = value as Record<string, unknown>;
	const id = str(e.id) && CHAT_ID.test(e.id) ? e.id : undefined;
	switch (e.type) {
		case "user":
		case "delta":
		case "text":
			return id && str(e.text) ? { type: e.type, id, text: chatText(e.text, CHAT_LIMITS.text, TRUNCATED) } : null;
		case "tool": {
			if (!id || !str(e.name) || !str(e.summary) || !["running", "ok", "failed"].includes(e.state as string)) return null;
			if ((e.detail !== undefined && !str(e.detail)) || (e.diff !== undefined && !str(e.diff))) return null;
			return {
				type: "tool", id, name: summaryLine(e.name), summary: summaryLine(e.summary), state: e.state as ToolState,
				...(str(e.detail) ? { detail: chatText(e.detail, CHAT_LIMITS.detail, TRUNCATED) } : {}),
				...(str(e.diff) ? { diff: chatText(e.diff, CHAT_LIMITS.detail, TRUNCATED) } : {}),
			};
		}
		case "question": {
			const questions = chatQuestions(e.questions);
			return id && questions ? { type: "question", id, questions } : null;
		}
		case "notice":
			return id && (e.level === "info" || e.level === "error") && str(e.text) ? { type: "notice", id, level: e.level, text: chatText(e.text, CHAT_LIMITS.field, "…") } : null;
		case "status":
			if (!AGENT_STATUSES.includes(e.status as AgentStatus) || (e.error !== undefined && !str(e.error))) return null;
			return { type: "status", status: e.status as AgentStatus, ...(str(e.error) ? { error: chatText(e.error, CHAT_LIMITS.field, "…") } : {}) };
		case "conversation":
			return str(e.id) && UUID.test(e.id) ? { type: "conversation", id: e.id } : null;
		default:
			return null;
	}
}

// User text: line breaks and tabs allowed, other control characters refused.
const USER_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/** `session:send`: `{ id, text }`, 1 byte to 64 KiB of text that isn't only white space. */
export function parseSend(value: unknown): { id: string; text: string } | null {
	const r = record(value, ["id", "text"]);
	if (!r || !isSessionId(r.id) || !isText(r.text) || !r.text.trim() || USER_TEXT.test(r.text) || !r.text.isWellFormed()) return null;
	return { id: r.id, text: r.text };
}

/** `session:answer`: `{ id, questionId, answers }`, at most 4 answers keyed by question text. */
export function parseAnswer(value: unknown): { id: string; questionId: string; answers: Record<string, string> } | null {
	const r = record(value, ["id", "questionId", "answers"]);
	if (!r || !isSessionId(r.id) || !str(r.questionId) || !CHAT_ID.test(r.questionId)) return null;
	const answers = r.answers;
	if (typeof answers !== "object" || answers === null || Array.isArray(answers) || Object.getPrototypeOf(answers) !== Object.prototype) return null;
	const entries = Object.entries(answers);
	if (entries.length === 0 || entries.length > CHAT_LIMITS.questions) return null;
	const ok = (text: unknown) => str(text) && text.trim() !== "" && Buffer.byteLength(text, "utf8") <= CHAT_LIMITS.field && !USER_TEXT.test(text) && text.isWellFormed();
	if (!entries.every(([key, answer]) => ok(key) && ok(answer))) return null;
	return { id: r.id, questionId: r.questionId, answers: Object.fromEntries(entries) as Record<string, string> };
}

/** `auth:login`: `{ cli }`. */
export function parseAuthLogin(value: unknown): Cli | null {
	const r = record(value, ["cli"]);
	return r && CLIS.includes(r.cli as Cli) ? (r.cli as Cli) : null;
}

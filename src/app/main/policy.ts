// Lokkit's launch policy: the argv each agent CLI starts with, the project-folder guard and the
// helpers around them. Pure apart from reading the filesystem: no electron, no child processes, no
// network, so `npm test` covers every limit here (invariants 2, 6 and 8; ADR-0003).
//
// M2 builds Discuss and Plan only. Build flags arrive in M4, so no call here can produce them.
import { realpathSync, statSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, sep } from "node:path";

export type Cli = "claude" | "codex";
export type Mode = "discuss" | "plan";
export type Form = "start" | "resume";

export const CLIS: readonly Cli[] = ["claude", "codex"];
export const MODES: readonly Mode[] = ["discuss", "plan"];
const FORMS: readonly Form[] = ["start", "resume"];

// The versions the live checks were last verified with (ADR-0003, CLI updates).
export const EXPECTED_VERSIONS: Readonly<Record<Cli, string>> = { claude: "2.1.341", codex: "0.175.0" };

// Claude built-in tools for Discuss and Plan. An allowlist, so a write tool added by a future
// version stays off; the write tools are also denied by name, because deny rules reach subagents.
export const CLAUDE_READ_ONLY_TOOLS: readonly string[] = [
	"Read", "Glob", "Grep", "Bash", "WebFetch", "WebSearch", "Agent",
	"TaskCreate", "TaskGet", "TaskList", "TaskUpdate", "TodoWrite", "AskUserQuestion", "ToolSearch",
];
export const CLAUDE_WRITE_TOOLS: readonly string[] = ["Edit", "Write", "NotebookEdit"];
// Built-in plugins that register tools at runtime despite --strict-mcp-config (M0 CD2, row 28).
export const CLAUDE_TOOL_PLUGINS: readonly string[] = ["cc-plugin-easel@builtin"];

export const CODEX_DISABLED_FEATURES: readonly string[] = ["hooks", "plugins", "apps", "memories", "multi_agent"];
// Claims the TUI's built-in thread-and-worktree server name with a never-started server (M0 F11).
export const CODEX_TUI_CLAIM: readonly string[] = ["-c", 'mcp_servers.codex_tui.command="/usr/bin/false"', "-c", "mcp_servers.codex_tui.enabled=false"];
// Read-only with writable temp folders (M0 F14). Codex refuses --sandbox together with this profile.
export const CODEX_RO_PROFILE = "lokkit_ro";
export const CODEX_RO_PROFILE_ARGS: readonly string[] = [
	"-c", `permissions.${CODEX_RO_PROFILE}={extends=":read-only", filesystem={":tmpdir"="write", ":slash_tmp"="write"}}`,
	"-c", `default_permissions="${CODEX_RO_PROFILE}"`,
];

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
	/** Codex: names of the MCP servers in the user's config, each turned off. */
	codexServers?: readonly string[];
}

export interface Launch {
	bin: string;
	args: string[];
	cwd: string;
	env: Record<string, string>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Control characters other than tab and newline, and DEL: TOML basic strings can't hold them raw.
const UNSAFE_PROMPT_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F]/;

export function buildLaunch(input: LaunchInput): Launch {
	const { cli, mode, form, project, bin, prompt } = input;
	if (!CLIS.includes(cli)) throw new Error(`unknown cli ${JSON.stringify(cli)}`);
	if (!MODES.includes(mode)) throw new Error(`unknown mode ${JSON.stringify(mode)}; Lokkit launches Discuss and Plan only`);
	if (!FORMS.includes(form)) throw new Error(`unknown form ${JSON.stringify(form)}`);
	if (typeof project !== "string" || !isAbsolute(project)) throw new Error("project must be an absolute path");
	if (typeof bin !== "string" || !isAbsolute(bin)) throw new Error("bin must be an absolute path");
	if (typeof prompt !== "string" || !prompt.trim() || UNSAFE_PROMPT_CHARS.test(prompt) || !prompt.isWellFormed()) {
		throw new Error("prompt must be non-empty text without control characters");
	}
	const args = cli === "claude" ? claudeArgs(input) : codexArgs(input);
	return { bin, args, cwd: project, env: childEnv(input.env) };
}

function claudeArgs({ form, project, prompt, claudeSessionId }: LaunchInput): string[] {
	if (typeof claudeSessionId !== "string" || !UUID.test(claudeSessionId)) throw new Error("claudeSessionId must be a UUID");
	const settings = {
		disableAllHooks: true,
		enabledPlugins: Object.fromEntries(CLAUDE_TOOL_PLUGINS.map((id) => [id, false])),
		sandbox: {
			enabled: true,
			failIfUnavailable: true,
			autoAllowBashIfSandboxed: true,
			allowUnsandboxedCommands: false,
			filesystem: { denyWrite: [project] },
		},
	};
	return [
		"--settings", JSON.stringify(settings),
		"--strict-mcp-config", "--mcp-config", JSON.stringify({ mcpServers: {} }),
		"--no-chrome",
		"--append-system-prompt", prompt,
		// The default (on) replays the first launch's prompt on every resume, so Switch to Plan
		// would keep the Discuss prompt.
		"--system-prompt-snapshot", "off",
		"--permission-mode", "manual",
		"--tools", CLAUDE_READ_ONLY_TOOLS.join(","),
		"--disallowedTools", ...CLAUDE_WRITE_TOOLS,
		// Row 27 candidate: sandboxed read-only commands run without prompts; the sandbox still
		// denies project writes and unsandboxed commands.
		"--allowedTools", "Bash",
		form === "start" ? "--session-id" : "--resume", claudeSessionId,
	];
}

function codexArgs({ form, project, prompt, codexServers }: LaunchInput): string[] {
	if (!Array.isArray(codexServers)) throw new Error("codexServers must be the list of configured server names");
	const args = form === "resume" ? ["resume"] : [];
	for (const feature of CODEX_DISABLED_FEATURES) args.push("--disable", feature);
	for (const name of codexServers) args.push("-c", `mcp_servers.${tomlKey(name)}.enabled=false`);
	args.push(
		...CODEX_TUI_CLAIM,
		"-a", "never",
		// A JSON string is a valid TOML basic string for the characters buildLaunch allows.
		"-c", `developer_instructions=${JSON.stringify(prompt)}`,
		...CODEX_RO_PROFILE_ARGS,
		"-C", project,
	);
	return args;
}

/** Codex -c keys are dotted paths; only bare TOML keys are accepted, so a strange name fails closed. */
export function tomlKey(name: string): string {
	if (typeof name !== "string" || !/^[A-Za-z0-9_-]+$/.test(name)) {
		throw new Error(`can't turn off the Codex MCP server ${JSON.stringify(name)}: unsupported name; not launching`);
	}
	return name;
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
}

/** The prompt a launch carries. Only the text differs: every Discuss and Plan launch is equally read-only. */
export function launchPrompt(prompts: Readonly<Prompts>, cli: Cli, mode: Mode): string {
	return cli === "codex" && mode === "discuss" ? prompts.combined : prompts[mode];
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
export async function pickBin(name: Cli, pathEnv: string, override?: string): Promise<string> {
	const candidates = override ? [override] : pathEnv.split(delimiter).filter(Boolean).map((dir) => join(dir, name));
	for (const candidate of candidates) {
		if (candidate.includes(SHIM_MARKER)) continue;
		try {
			const real = await realpath(candidate);
			const info = await stat(real);
			if (info.isFile() && (info.mode & 0o111) !== 0 && !real.includes(SHIM_MARKER)) return real;
		} catch {
			// missing or unreadable; try the next one
		}
	}
	const envName = `LOKKIT_${name.toUpperCase()}_BIN`;
	throw new Error(override
		? `${envName} points to ${override}, which isn't an executable file.`
		: `No real \`${name}\` found on PATH (cmux shims skipped). Set ${envName}.`);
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

function isInside(path: string, root: string): boolean {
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

export type SessionResult = { ok: true; session: SessionInfo } | { ok: false; error: string };

export type MenuCommand =
	| { type: "open-project" }
	| { type: "new-session"; cli: Cli; mode: Mode }
	| { type: "switch-to-plan" }
	| { type: "close-session" }
	| { type: "next-session" }
	| { type: "previous-session" }
	| { type: "focus-tabs" };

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

export function parseStartRequest(value: unknown): { cli: Cli; mode: Mode; cols: number; rows: number } | null {
	const r = record(value, ["cli", "mode", "cols", "rows"]);
	if (!r || !CLIS.includes(r.cli as Cli) || !MODES.includes(r.mode as Mode) || !isSize(r.cols, 1000) || !isSize(r.rows, 500)) return null;
	return { cli: r.cli as Cli, mode: r.mode as Mode, cols: r.cols, rows: r.rows };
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

/**
 * Names from `codex mcp list --json`. Only `name` is read: other fields can carry secrets. Anything
 * unexpected throws, so the launch fails closed.
 */
export function parseCodexServers(stdout: string): string[] {
	let servers: unknown;
	try {
		servers = JSON.parse(stdout);
	} catch {
		throw new Error("`codex mcp list --json` printed something Lokkit can't read; not launching.");
	}
	if (!Array.isArray(servers)) throw new Error("`codex mcp list --json` printed something Lokkit can't read; not launching.");
	return servers.map((server: unknown) => {
		const name = typeof server === "object" && server !== null ? (server as { name?: unknown }).name : undefined;
		return tomlKey(name as string);
	});
}

import { strict as assert } from "node:assert";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	buildLaunch, canSwitchToPlan, checkProject, childEnv, CLAUDE_READ_ONLY_TOOLS, CLAUDE_WRITE_TOOLS, CLIS, CODEX_DISABLED_FEATURES,
	CODEX_RO_PROFILE_ARGS, CODEX_TUI_CLAIM, combinedPrompt, CSP, isAllowedNavigation, launchPrompt, MAX_INPUT_BYTES, MODES, parseCodexServers, parseInput,
	parseResize, parseSessionId, parseStartRequest, parseVersion, pickBin, planPrompt, tomlKey, windowOptions,
	type Cli, type Form, type LaunchInput, type Mode,
} from "./policy.ts";

const REPO = realpathSync(fileURLToPath(new URL("../../..", import.meta.url)));
const PROMPTS = fileURLToPath(new URL("../prompts/", import.meta.url));
const readPrompt = (name: string) => readFileSync(join(PROMPTS, name), "utf8");
const DISCUSS = readPrompt("discuss.md");
const PLAN = planPrompt(readPrompt("plan.md"), readPrompt("plan-template.md"));
const COMBINED = combinedPrompt(DISCUSS, PLAN);
const UUID = "123e4567-e89b-42d3-a456-426614174000";
const FORMS: Form[] = ["start", "resume"];

function input(cli: Cli, mode: Mode, form: Form, extra: Partial<LaunchInput> = {}): LaunchInput {
	return {
		cli, mode, form,
		project: REPO,
		bin: "/usr/bin/true",
		prompt: mode === "discuss" ? DISCUSS : PLAN,
		env: { PATH: "/usr/bin", HOME: "/Users/someone" },
		claudeSessionId: UUID,
		codexServers: ["github", "my-server_2"],
		...extra,
	};
}

const every = () => CLIS.flatMap((cli) => MODES.flatMap((mode) => FORMS.map((form) => ({ cli, mode, form }))));
const after = (args: string[], flag: string) => {
	const i = args.indexOf(flag);
	assert.notEqual(i, -1, `${flag} is missing`);
	return args[i + 1]!;
};
// Every arg except the one that carries the prompt text, which may contain any words.
const nonPromptArgs = (cli: Cli, args: string[]) => cli === "claude"
	? args.filter((_, i) => args[i - 1] !== "--append-system-prompt")
	: args.filter((a) => !a.startsWith("developer_instructions="));

test("invariant 2: every Claude Discuss and Plan launch carries the read-only sandbox and tool limits", () => {
	for (const mode of MODES) for (const form of FORMS) {
		const { args, cwd } = buildLaunch(input("claude", mode, form));
		assert.equal(cwd, REPO);
		const settingsArg = after(args, "--settings");
		assert.ok(settingsArg.startsWith("{"), "--settings must be inline JSON, never a file path");
		const settings = JSON.parse(settingsArg);
		assert.equal(settings.disableAllHooks, true);
		assert.deepEqual(settings.enabledPlugins, { "cc-plugin-easel@builtin": false });
		assert.deepEqual(settings.sandbox, {
			enabled: true,
			failIfUnavailable: true,
			autoAllowBashIfSandboxed: true,
			allowUnsandboxedCommands: false,
			filesystem: { denyWrite: [REPO] },
		});
		assert.equal(after(args, "--tools"), CLAUDE_READ_ONLY_TOOLS.join(","));
		for (const tool of CLAUDE_WRITE_TOOLS) assert.ok(!CLAUDE_READ_ONLY_TOOLS.includes(tool));
		const d = args.indexOf("--disallowedTools");
		assert.deepEqual(args.slice(d + 1, d + 1 + CLAUDE_WRITE_TOOLS.length), CLAUDE_WRITE_TOOLS);
		assert.equal(after(args, "--permission-mode"), "manual");
		assert.equal(after(args, "--allowedTools"), "Bash");
		assert.ok(args.includes("--strict-mcp-config"));
		assert.deepEqual(JSON.parse(after(args, "--mcp-config")), { mcpServers: {} });
		assert.ok(args.includes("--no-chrome"));
		assert.equal(after(args, "--system-prompt-snapshot"), "off");
		assert.equal(after(args, "--append-system-prompt"), mode === "discuss" ? DISCUSS : PLAN);
	}
});

test("invariant 2: every Codex Discuss and Plan launch carries the lokkit_ro profile and never --sandbox", () => {
	for (const mode of MODES) for (const form of FORMS) {
		const { args, cwd } = buildLaunch(input("codex", mode, form));
		assert.equal(cwd, REPO);
		for (const feature of CODEX_DISABLED_FEATURES) {
			assert.ok(args.some((a, i) => a === "--disable" && args[i + 1] === feature), `--disable ${feature} is missing`);
		}
		const joined = args.join("\n");
		for (const part of [...CODEX_RO_PROFILE_ARGS, ...CODEX_TUI_CLAIM]) assert.ok(args.includes(part), `${part} is missing`);
		assert.ok(!args.includes("--sandbox") && !args.includes("-s"), "--sandbox must never be passed");
		assert.ok(!joined.includes("workspace-write") && !joined.includes("danger-full-access"));
		assert.equal(after(args, "-a"), "never");
		assert.deepEqual(args.slice(-2), ["-C", REPO]);
		assert.ok(args.includes("mcp_servers.github.enabled=false"));
		assert.ok(args.includes("mcp_servers.my-server_2.enabled=false"));
		const instructions = args.find((a) => a.startsWith("developer_instructions="))!;
		assert.equal(JSON.parse(instructions.slice("developer_instructions=".length)), mode === "discuss" ? DISCUSS : PLAN);
	}
});

test("invariant 1: prompts and settings are passed inline, never as files", () => {
	for (const { cli, mode, form } of every()) {
		const { args } = buildLaunch(input(cli, mode, form));
		for (const arg of args) {
			if (arg.startsWith("--")) assert.ok(!arg.endsWith("-file"), `${arg} would read a file the agent could rewrite`);
		}
	}
});

test("invariant 6: no launch runs headlessly or bypasses permissions", () => {
	const banned = new Set(["-p", "--print", "exec", "--bg", "--background", "--yolo", "--full-auto"]);
	for (const { cli, mode, form } of every()) {
		const { args } = buildLaunch(input(cli, mode, form));
		for (const arg of nonPromptArgs(cli, args)) {
			assert.ok(!banned.has(arg), `${cli} ${mode} ${form}: ${arg}`);
			assert.ok(!arg.startsWith("--dangerously"), `${cli} ${mode} ${form}: ${arg}`);
			assert.ok(!/bypassPermissions|acceptEdits|dontAsk/.test(arg), `${cli} ${mode} ${form}: ${arg}`);
		}
	}
});

test("resume keeps the same limits: only the session flag, the prompt and Codex's subcommand differ", () => {
	const claudeStart = buildLaunch(input("claude", "discuss", "start")).args;
	const claudeResume = buildLaunch(input("claude", "plan", "resume")).args;
	const normalize = (args: string[]) => args.map((a, i) => (args[i - 1] === "--append-system-prompt" ? "<prompt>" : a));
	assert.deepEqual(normalize(claudeStart).slice(0, -2), normalize(claudeResume).slice(0, -2));
	assert.deepEqual(claudeStart.slice(-2), ["--session-id", UUID]);
	assert.deepEqual(claudeResume.slice(-2), ["--resume", UUID]);

	const codexStart = buildLaunch(input("codex", "discuss", "start")).args;
	const codexResume = buildLaunch(input("codex", "plan", "resume")).args;
	const strip = (args: string[]) => args.map((a) => (a.startsWith("developer_instructions=") ? "<prompt>" : a));
	assert.equal(codexResume[0], "resume");
	assert.deepEqual(strip(codexStart), strip(codexResume.slice(1)));
});

test("Build and unknown values can't be launched", () => {
	assert.throws(() => buildLaunch(input("claude", "build" as Mode, "start")), /Discuss and Plan only/);
	assert.throws(() => buildLaunch(input("codex", "build" as Mode, "resume")), /Discuss and Plan only/);
	assert.throws(() => buildLaunch(input("gemini" as Cli, "discuss", "start")), /unknown cli/);
	assert.throws(() => buildLaunch(input("claude", "discuss", "fork" as Form)), /unknown form/);
	assert.throws(() => buildLaunch(input("claude", "discuss", "start", { project: "relative/dir" })), /absolute/);
	assert.throws(() => buildLaunch(input("claude", "discuss", "start", { bin: "claude" })), /absolute/);
	assert.throws(() => buildLaunch(input("claude", "discuss", "start", { claudeSessionId: "not-a-uuid" })), /UUID/);
	assert.throws(() => buildLaunch(input("codex", "discuss", "start", { codexServers: undefined })), /codexServers/);
	assert.throws(() => buildLaunch(input("codex", "discuss", "start", { prompt: "" })), /prompt/);
	assert.throws(() => buildLaunch(input("codex", "discuss", "start", { prompt: "a\u0007b" })), /prompt/);
	assert.throws(() => buildLaunch(input("codex", "discuss", "start", { prompt: "a\u007Fb" })), /prompt/);
	assert.throws(() => buildLaunch(input("codex", "discuss", "start", { prompt: "a\uD800b" })), /prompt/);
});

test("Codex server names that aren't bare TOML keys fail closed", () => {
	assert.equal(tomlKey("ok_name-1"), "ok_name-1");
	for (const bad of ["a.b", "a b", "a=b", 'a"b', "", "ünï"]) {
		assert.throws(() => buildLaunch(input("codex", "discuss", "start", { codexServers: [bad] })), /unsupported name/);
	}
});

test("argv stays well under the OS limit with the full Plan and combined prompts", () => {
	for (const extra of [{}, { prompt: COMBINED }]) for (const cli of CLIS) {
		const { args } = buildLaunch(input(cli, "plan", "resume", extra));
		const bytes = args.reduce((n, a) => n + Buffer.byteLength(a) + 1, 0);
		assert.ok(bytes < 256 * 1024, `${cli}: ${bytes} bytes`);
	}
});

test("row B fallback: Codex Discuss carries Discuss then Plan, and only Claude can switch to Plan", () => {
	const prompts = { discuss: DISCUSS, plan: PLAN, combined: COMBINED };
	assert.equal(launchPrompt(prompts, "codex", "discuss"), COMBINED);
	assert.equal(launchPrompt(prompts, "codex", "plan"), PLAN);
	assert.equal(launchPrompt(prompts, "claude", "discuss"), DISCUSS);
	assert.equal(launchPrompt(prompts, "claude", "plan"), PLAN);
	assert.ok(COMBINED.startsWith(DISCUSS.trimEnd()), "Discuss comes first");
	assert.ok(COMBINED.trimEnd().endsWith(PLAN.trimEnd()), "the whole Plan prompt follows");
	assert.ok(COMBINED.indexOf("asks you to move to Plan") < COMBINED.indexOf("You are in Lokkit's Plan mode."), "Plan applies only on request");
	assert.ok(COMBINED.includes("Session → Switch to Plan isn't available"), "it overrides Discuss's Switch to Plan suggestion");
	assert.deepEqual(CLIS.flatMap((cli) => MODES.filter((mode) => canSwitchToPlan(cli, mode)).map((mode) => `${cli} ${mode}`)), ["claude discuss"]);
	// The combined prompt is still a Discuss launch: same read-only limits, and buildLaunch accepts it.
	const { args } = buildLaunch(input("codex", "discuss", "start", { prompt: COMBINED }));
	assert.ok(args.includes(`developer_instructions=${JSON.stringify(COMBINED)}`));
	for (const arg of CODEX_RO_PROFILE_ARGS) assert.ok(args.includes(arg));
});

test("childEnv drops Electron's variables and NODE_OPTIONS and sets the terminal type", () => {
	const env = childEnv({ PATH: "/usr/bin", HOME: "/h", NODE_OPTIONS: "--inspect", ELECTRON_RUN_AS_NODE: "1", ELECTRON_NO_ATTACH_CONSOLE: "1", GONE: undefined });
	assert.deepEqual(env, { PATH: "/usr/bin", HOME: "/h", TERM: "xterm-256color", COLORTERM: "truecolor" });
	assert.deepEqual(buildLaunch(input("claude", "discuss", "start", { env: { PATH: "/x", NODE_OPTIONS: "-r evil" } })).env,
		{ PATH: "/x", TERM: "xterm-256color", COLORTERM: "truecolor" });
});

test("parseVersion reads the first x.y.z", () => {
	assert.equal(parseVersion("2.1.340 (Claude Code)"), "2.1.340");
	assert.equal(parseVersion("WARNING: proceeding, even though we could not create PATH aliases\ncodex-cli 0.175.0"), "0.175.0");
	assert.equal(parseVersion("no version here"), null);
});

test("pickBin skips cmux shims and honours the override", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "lokkit-pickbin-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const shimDir = join(dir, "cmux-cli-shims", "id");
	const realDir = join(dir, "bin");
	mkdirSync(shimDir, { recursive: true });
	mkdirSync(realDir);
	for (const d of [shimDir, realDir]) {
		writeFileSync(join(d, "codex"), "#!/bin/sh\n");
		chmodSync(join(d, "codex"), 0o755);
	}
	writeFileSync(join(dir, "not-exec"), "");
	const realBin = realpathSync(join(realDir, "codex"));
	assert.equal(await pickBin("codex", [shimDir, realDir].join(":")), realBin);
	// A link from a normal folder into the shim folder still resolves to the shim, so it's skipped.
	const linkDir = join(dir, "links");
	mkdirSync(linkDir);
	symlinkSync(join(shimDir, "codex"), join(linkDir, "codex"));
	assert.equal(await pickBin("codex", [linkDir, realDir].join(":")), realBin);
	await assert.rejects(pickBin("codex", shimDir), /No real `codex` found on PATH \(cmux shims skipped\)\. Set LOKKIT_CODEX_BIN\./);
	assert.equal(await pickBin("codex", "", join(realDir, "codex")), realBin);
	await assert.rejects(pickBin("codex", realDir, join(dir, "not-exec")), /LOKKIT_CODEX_BIN points to/);
});

test("invariant 2: checkProject refuses temp folders, folders containing temp, and non-folders", (t) => {
	assert.deepEqual(checkProject(REPO), { ok: true, path: REPO });
	const scratch = mkdtempSync(join(tmpdir(), "lokkit-project-"));
	t.after(() => rmSync(scratch, { recursive: true, force: true }));
	for (const path of [tmpdir(), scratch, "/tmp", "/private/tmp", "/var/folders", "/tmp/../tmp"]) {
		const r = checkProject(path);
		assert.equal(r.ok, false, path);
		if (!r.ok) assert.match(r.message, /temporary folder/, path);
	}
	for (const path of ["/", "/private", "/var", "/private/var"]) {
		const r = checkProject(path);
		assert.equal(r.ok, false, path);
		if (!r.ok) assert.match(r.message, /contains a temporary folder/, path);
	}
	if (process.platform === "darwin") assert.equal(checkProject("/TMP").ok, false);
	const notDir = checkProject(join(REPO, "package.json"));
	assert.equal(notDir.ok, false);
	if (!notDir.ok) assert.match(notDir.message, /isn't a folder/);
	assert.equal(checkProject("/no/such/lokkit/folder").ok, false);
	assert.equal(checkProject("relative/path").ok, false);
});

test("the ported prompts carry no Pi tools, skills or paths", () => {
	const banned = ["ccc_search", "discussion_notes", "recall_memory", "spawn_explorer", "capture_note", "explorer",
		"/mode", "workflow_plan", "impeccable", "SKILL.md", "pi-extensions", ".pi/", "IMPECCABLE"];
	for (const name of ["discuss.md", "plan.md", "plan-template.md"]) {
		const text = readPrompt(name);
		for (const word of banned) assert.ok(!text.includes(word), `${name} mentions ${word}`);
		assert.ok(!/\bPi\b/.test(text), `${name} mentions Pi`);
	}
	assert.ok(PLAN.includes("# Structured Plan Template"), "the Plan prompt carries the template");
	assert.ok(DISCUSS.startsWith("You are in Lokkit's Discuss mode."));
	assert.ok(PLAN.startsWith("You are in Lokkit's Plan mode."));
	// Live finding R1: a resumed agent sees only the Plan prompt and took its Discuss turns for mistakes.
	assert.ok(PLAN.includes("Lokkit has switched it to Plan"), "the Plan prompt tells a resumed agent about Switch to Plan");
});

test("invariant 8: nothing under src/app imports Pi", () => {
	const root = fileURLToPath(new URL("..", import.meta.url));
	const specifier = /\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\brequire\s*\(\s*["']([^"']+)["']\s*\)|^\s*import\s*["']([^"']+)["']/gm;
	const files = readdirSync(root, { recursive: true }).map(String).filter((f) => /\.(?:[cm]?[jt]sx?)$/.test(f));
	assert.ok(files.length > 0);
	for (const file of files) {
		for (const m of readFileSync(join(root, file), "utf8").matchAll(specifier)) {
			const spec = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";
			assert.ok(!/pi-extensions|@lopezpetergabriel|(?:^|\/)\.pi\//.test(spec), `${file} imports ${spec}`);
		}
	}
});

test("invariant 10: windows get a sandboxed renderer with no Node access and no webviews", () => {
	const options = windowOptions("/abs/out/preload/preload.cjs");
	assert.deepEqual(options.webPreferences, {
		preload: "/abs/out/preload/preload.cjs",
		sandbox: true,
		contextIsolation: true,
		nodeIntegration: false,
		webviewTag: false,
	});
	assert.equal(options.minWidth, 900);
	assert.equal(options.minHeight, 600);
	assert.throws(() => windowOptions("out/preload/preload.cjs"), /absolute/);
});

test("invariant 10: the renderer may navigate only to its own index.html", () => {
	const index = "file:///Applications/Lokkit/out/renderer/index.html";
	assert.equal(isAllowedNavigation(index, index), true);
	assert.equal(isAllowedNavigation(`${index}#tab`, index), true);
	for (const url of [
		"http://localhost:5173/", "https://example.com/", "http://127.0.0.1/index.html",
		"file:///Applications/Lokkit/out/renderer/other.html", "file:///etc/passwd",
		"file:///Applications/Lokkit/out/renderer/index.html?x=1", "file://evil.host/Applications/Lokkit/out/renderer/index.html",
		"javascript:alert(1)", "data:text/html,hi", "about:blank", "not a url", "",
	]) {
		assert.equal(isAllowedNavigation(url, index), false, url);
	}
	assert.equal(isAllowedNavigation(index, "https://example.com/index.html"), false);
});

test("invariant 10: the CSP allows only bundled scripts, inline styles and no network, and index.html carries it", () => {
	const directives = new Map(CSP.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name!, values]));
	assert.deepEqual(directives.get("default-src"), ["'none'"]);
	assert.deepEqual(directives.get("script-src"), ["'self'"]);
	assert.deepEqual(directives.get("connect-src"), ["'none'"]);
	// Inline styles only, for xterm.js (approved 2026-12-09); scripts never inline.
	assert.deepEqual(directives.get("style-src"), ["'self'", "'unsafe-inline'"]);
	assert.ok(!/unsafe-eval|wasm-unsafe-eval|https?:|ws:|\*/.test(CSP), CSP);
	const html = readFileSync(join(REPO, "src/app/renderer/index.html"), "utf8");
	const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
	assert.equal(meta?.[1], CSP, "index.html's CSP must match policy.ts");
});

test("invariant 7: no npm script starts a dev server or a debugging port", () => {
	const { scripts } = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> };
	for (const [name, script] of Object.entries(scripts)) {
		assert.ok(!/electron-vite\s+(?:dev|preview|serve)|\bvite(?:\s+(?:dev|serve|preview))?\s*(?:$|&&)|--inspect|remote-debugging/.test(script), `${name}: ${script}`);
	}
	assert.match(scripts.start ?? "", /^electron-vite build && electron \.$/);
});

test("invariant 10: src/app never renders raw HTML", () => {
	const root = fileURLToPath(new URL("..", import.meta.url));
	const files = readdirSync(root, { recursive: true }).map(String).filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !/\.test\.[jt]s$/.test(f));
	for (const file of files) {
		const text = readFileSync(join(root, file), "utf8");
		assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML|document\.write/.test(text), file);
	}
});

test("invariant 10: IPC start requests accept only the known CLIs, modes and sane sizes", () => {
	assert.deepEqual(parseStartRequest({ cli: "claude", mode: "discuss", cols: 80, rows: 24 }), { cli: "claude", mode: "discuss", cols: 80, rows: 24 });
	assert.deepEqual(parseStartRequest({ cli: "codex", mode: "plan", cols: 1000, rows: 500 }), { cli: "codex", mode: "plan", cols: 1000, rows: 500 });
	const bad: unknown[] = [
		null, undefined, "claude", [], 1,
		{ cli: "claude", mode: "build", cols: 80, rows: 24 },
		{ cli: "gemini", mode: "discuss", cols: 80, rows: 24 },
		{ cli: "claude", mode: "discuss", cols: 1, rows: 24 },
		{ cli: "claude", mode: "discuss", cols: 1001, rows: 24 },
		{ cli: "claude", mode: "discuss", cols: 80, rows: 501 },
		{ cli: "claude", mode: "discuss", cols: 80.5, rows: 24 },
		{ cli: "claude", mode: "discuss", cols: "80", rows: 24 },
		{ cli: "claude", mode: "discuss", cols: 80 },
		// Nothing may ride along: no project, args or env from the renderer.
		{ cli: "claude", mode: "discuss", cols: 80, rows: 24, project: "/" },
		{ cli: "claude", mode: "discuss", cols: 80, rows: 24, args: ["--dangerously-skip-permissions"] },
		Object.assign(Object.create({ inherited: 1 }), { cli: "claude", mode: "discuss", cols: 80, rows: 24 }),
	];
	for (const value of bad) assert.equal(parseStartRequest(value), null, JSON.stringify(value));
});

test("invariant 10: IPC input, resize and id payloads are checked", () => {
	const id = "123e4567-e89b-42d3-a456-426614174000";
	assert.deepEqual(parseInput({ id, data: "ls\r" }), { id, data: "ls\r" });
	assert.deepEqual(parseInput({ id, data: "x".repeat(MAX_INPUT_BYTES) }), { id, data: "x".repeat(MAX_INPUT_BYTES) });
	assert.equal(parseInput({ id, data: "x".repeat(MAX_INPUT_BYTES + 1) }), null);
	assert.equal(parseInput({ id, data: "é".repeat(MAX_INPUT_BYTES / 2 + 1) }), null, "the limit counts UTF-8 bytes");
	for (const value of [{ id, data: 1 }, { id: "nope", data: "x" }, { id, data: "x", extra: 1 }, { data: "x" }, null]) {
		assert.equal(parseInput(value), null, JSON.stringify(value));
	}
	assert.deepEqual(parseResize({ id, cols: 2, rows: 2 }), { id, cols: 2, rows: 2 });
	for (const value of [{ id, cols: 0, rows: 24 }, { id, cols: 80, rows: 1 }, { id, cols: 80, rows: Infinity }, { id: 1, cols: 80, rows: 24 }]) {
		assert.equal(parseResize(value), null, JSON.stringify(value));
	}
	assert.equal(parseSessionId({ id }), id);
	for (const value of [{ id: "../x" }, { id, more: 1 }, id, null]) assert.equal(parseSessionId(value), null);
});

test("codex mcp list output: only names are read, and anything odd fails closed", () => {
	assert.deepEqual(parseCodexServers('[{"name":"github","command":"npx","env":{"TOKEN":"secret"}},{"name":"my-server_2"}]'), ["github", "my-server_2"]);
	assert.deepEqual(parseCodexServers("[]"), []);
	assert.throws(() => parseCodexServers("not json"), /can't read; not launching/);
	assert.throws(() => parseCodexServers('{"name":"github"}'), /can't read; not launching/);
	assert.throws(() => parseCodexServers('[{"command":"x"}]'), /unsupported name/);
	assert.throws(() => parseCodexServers('[{"name":"a.b"}]'), /unsupported name/);
	assert.throws(() => parseCodexServers("[null]"), /unsupported name/);
});

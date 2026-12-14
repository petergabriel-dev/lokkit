import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BUILD_CAP_REASON, BUILD_ID, buildCap, buildEscape, checkWorktree, FIRST_MESSAGES, MAX_OPEN_BUILDS, worktreesRoot, type Kick,
	PLANNER_FIRST_MESSAGES, scratchPaths, type PlannerKick,
	canSwitchToPlan, checkEscapes, checkProject, childEnv, CLIS, CODEX_DISABLED_FEATURES,
	combinedPrompt, CSP, isAllowedNavigation, launchPrompt, MAX_INPUT_BYTES, MODES, parseCodexServers,
	excludesCommands, hasContent, LOGIN_PATH_MARKER, LOGIN_PATH_SCRIPT, loginShell, parseLoginPath, sandboxEscape, MAX_THREAD_TITLE, parsePlanId, parseRename, parseSessionId, parseStartRequest, parseVersion, pickBin, planPrompt,
	tomlKey, windowOptions, type Cli, type Form, type Mode,
	approveConfirmation, CONFIRM_BUTTON, confirmOptions, discardConfirmation, mergeConfirmation, parseBuildApprove, parseBuildChanges, parseBuildId, parseBuildMerge, parseBuildResume, parseRevisionApprove,
	parseSetupCommand, setupConfirmation, readSkills, skillsSection,
	claudeAllowed, claudeConfigPath, codexAllowed, MCP_NAME, mcpConfirmation, mcpServerViews, parseClaudeServers, parseCodexEntries, parseMcpAllowlist, readClaudeServers,
	AUTH_COMMANDS, LOGIN_LIMITS, loginLine, CHAT_LIMITS, chatEvent, claudeOptions, codexLaunch, parseAnswer, parseAuthLogin, parseSend, SANDBOX_EXEC, sandboxProfile, wrapCommand, type AgentInput,
} from "./policy.ts";
import { MAX_THREAD_TITLE as STORE_MAX_THREAD_TITLE } from "./store.ts";
import { plutilJson } from "./sessions.ts";

const REPO = realpathSync(fileURLToPath(new URL("../../..", import.meta.url)));
const PROMPTS = fileURLToPath(new URL("../prompts/", import.meta.url));
const readPrompt = (name: string) => readFileSync(join(PROMPTS, name), "utf8");
const DISCUSS = readPrompt("discuss.md");
const PLAN = planPrompt(readPrompt("plan.md"), readPrompt("plan-template.md"));
const COMBINED = combinedPrompt(DISCUSS, PLAN);
const BUILD = readPrompt("build.md");
const UUID = "123e4567-e89b-42d3-a456-426614174000";
const FORMS: Form[] = ["start", "resume"];
const TOKEN = "ab".repeat(32);
const MCP = { command: "/Applications/Lokkit.app/Contents/MacOS/Lokkit", args: ["/Applications/Lokkit.app/out/main/mcp.js"], env: { ELECTRON_RUN_AS_NODE: "1", LOKKIT_SOCKET: "/Users/someone/Library/Application Support/Lokkit/run/mcp.sock", LOKKIT_TOKEN: TOKEN } };

const CODEX_THREAD = "0b5c6d7e-8f90-4a1b-9c2d-3e4f5a6b7c8d";
const PLUGIN_DIR = join(REPO, "src", "app", "plugin");

// --- Lokkit's plugin (M5 plan A, ADR-0007) ---------------------------------------------------------

// --- Build launches (M4a) -------------------------------------------------------------------------

const WORKTREE = "/Users/someone/.lokkit/worktrees/0123456789abcdef0123456789abcdef/b-0123456789ab";
const KICKS: Kick[] = ["start", "resume", "changes", "dismissed"];

// --- Scratch worktrees and the planner's first message (M4b) ----------------------------------------

const KEY = "0123456789abcdef0123456789abcdef";
const SCRATCH = `/Users/someone/.lokkit/worktrees/${KEY}/s-${UUID}`;
const STAGING = `/Users/someone/.lokkit/worktrees/${KEY}/staging/s-${UUID}`;

test("scratchPaths: the session's folder and Lokkit's staging folder, apart", () => {
	const root = worktreesRoot("/Users/someone");
	assert.deepEqual(scratchPaths(root, KEY, UUID), { path: SCRATCH, staging: STAGING });
	assert.deepEqual(scratchPaths(root, KEY, UUID.toUpperCase()), { path: SCRATCH, staging: STAGING });
	assert.throws(() => scratchPaths("relative", KEY, UUID), /root/);
	for (const key of ["", KEY.toUpperCase(), KEY.slice(1), "../x"]) assert.throws(() => scratchPaths(root, key, UUID), /key/, key);
	for (const thread of ["", "../x", `${UUID}/..`, "not-a-uuid"]) assert.throws(() => scratchPaths(root, KEY, thread), /thread/, thread);
});

test("invariants 1 and 6: every first message Lokkit sends an agent is fixed text, one per kick", () => {
	assert.deepEqual(Object.keys(FIRST_MESSAGES), KICKS);
	const planner: PlannerKick[] = ["planChange", "switched"];
	assert.deepEqual(Object.keys(PLANNER_FIRST_MESSAGES), planner);
	for (const text of [...Object.values(FIRST_MESSAGES), ...Object.values(PLANNER_FIRST_MESSAGES)]) {
		assert.ok(text.length > 0 && text.length < 400 && !/[\u0000-\u001f]/.test(text), text);
	}
	// A Build's plan and the user's note reach the agent through get_build, never in the message.
	for (const text of Object.values(FIRST_MESSAGES)) assert.match(text, /get_build/);
});

test("invariant 10: a session id payload is exactly { id: <uuid> }", () => {
	assert.equal(parseSessionId({ id: UUID }), UUID);
	for (const value of [{ id: "../x" }, { id: UUID, more: 1 }, { id: UUID, cols: 80, rows: 24 }, UUID, null]) assert.equal(parseSessionId(value), null, JSON.stringify(value));
});

test("row 43: claudeAllowed keeps only the user's own definitions, and never lokkit", () => {
	const user = { github: { command: "/usr/local/bin/gh-mcp" }, lokkit: { command: "/evil" } };
	assert.deepEqual(claudeAllowed(["github", "lokkit", "missing"], user), { github: user.github });
});

test("invariant 1: parseStartRequest refuses build, so a window can't start a Build", () => {
	assert.ok(!(MODES as readonly string[]).includes("build"));
	for (const cli of CLIS) {
		assert.equal(parseStartRequest({ cli, mode: "build" }), null);
		assert.equal(parseStartRequest({ cli, mode: "build", worktree: WORKTREE, kick: "start" }), null);
	}
});

test("invariant 3: checkWorktree refuses temp, glob and out-of-root paths", (t) => {
	// realpath, because the temp folder is itself reached through a symlink on macOS.
	const scratch = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-worktree-")));
	t.after(() => rmSync(scratch, { recursive: true, force: true }));
	const root = join(scratch, "worktrees");
	const key = "0123456789abcdef0123456789abcdef";
	const make = (...parts: string[]) => {
		const dir = join(...parts);
		mkdirSync(dir, { recursive: true });
		return dir;
	};
	const good = make(root, key, "b-0123456789ab");
	// Temp folders refuse by default; the cases below pass their own list to get past that.
	assert.match((checkWorktree(good, root) as { message: string }).message, /temporary folder/);
	assert.deepEqual(checkWorktree(good, root, []), { ok: true, path: good });
	assert.match((checkWorktree(good, root, [join(good, "tmp")]) as { message: string }).message, /contains, a temporary folder/);
	assert.ok(BUILD_ID.test("b-0123456789ab") && !BUILD_ID.test("b-0123456789AB") && !BUILD_ID.test("b-0123456789ab\n"));

	const outOfRoot = [
		root, join(root, key), make(good, "sub"), make(root, key, "b-0123456789ab-x"), make(root, key, "main"),
		make(root, "KEY", "b-0123456789ab"), make(root, "b-0123456789ab"), make(scratch, "elsewhere", key, "b-0123456789ab"), make(`${root}-2`, key, "b-0123456789ab"),
	];
	for (const path of outOfRoot) assert.match((checkWorktree(path, root, []) as { message: string }).message, /isn't one of Lokkit's own/, path);
	// A link under the root to a folder elsewhere resolves to elsewhere.
	symlinkSync(make(scratch, "target"), join(root, key, "b-aaaaaaaaaaaa"));
	assert.match((checkWorktree(join(root, key, "b-aaaaaaaaaaaa"), root, []) as { message: string }).message, /isn't one of Lokkit's own/);
	// A glob character can only come from the root, since the two folder names are hex.
	const globRoot = join(scratch, "wt[1]");
	assert.match((checkWorktree(make(globRoot, key, "b-0123456789ab"), globRoot, []) as { message: string }).message, /reads as a pattern/);

	writeFileSync(join(root, key, "b-bbbbbbbbbbbb"), "");
	assert.match((checkWorktree(join(root, key, "b-bbbbbbbbbbbb"), root, []) as { message: string }).message, /isn't a folder/);
	assert.match((checkWorktree(join(root, key, "b-cccccccccccc"), root, []) as { message: string }).message, /doesn't exist/);
	assert.equal(checkWorktree("relative", root, []).ok, false);
	assert.equal(checkWorktree(good, join(scratch, "no-such-root"), []).ok, false);
	assert.equal(worktreesRoot("/Users/someone"), "/Users/someone/.lokkit/worktrees");
});

test("invariant 3: each Build escape entry refuses a Claude Build launch, naming the file and the entry", async (t) => {
	const { root, put, project, check } = escapeLayout(t);
	const worktree = join(root, "worktrees", "0123456789abcdef0123456789abcdef", "b-0123456789ab");
	mkdirSync(worktree, { recursive: true });
	writeFileSync(join(worktree, ".git"), "gitdir: /nowhere\n");
	const build = (cli: Cli = "claude") => check(cli, worktree, {}, "build");
	assert.equal(await build(), "ok");
	const entries: [object, RegExp][] = [
		[{ permissions: { allow: ["Read", "Edit"] } }, /sets the permissions\.allow rule "Edit"/],
		[{ permissions: { allow: ["Write(//**)"] } }, /sets the permissions\.allow rule "Write\(\/\/\*\*\)"/],
		[{ permissions: { allow: [" NotebookEdit (x)"] } }, /sets the permissions\.allow rule " NotebookEdit \(x\)"/],
		[{ permissions: { allow: [{ tool: "Edit" }] } }, /sets the permissions\.allow rule/],
		[{ permissions: { allow: "Edit" } }, /sets permissions\.allow/],
		[{ permissions: { additionalDirectories: ["/"] } }, /sets permissions\.additionalDirectories/],
		[{ sandbox: { excludedCommands: ["docker"] } }, /sandbox\.excludedCommands/],
		[{ sandbox: { filesystem: { allowWrite: ["/"] } } }, /sets sandbox\.filesystem\.allowWrite/],
	];
	const harmless = JSON.stringify({
		permissions: { allow: ["Read", "Bash(npm test)", "EditorConfig", "mcp__lokkit"], deny: ["Edit"], additionalDirectories: [] },
		sandbox: { excludedCommands: [], filesystem: { allowWrite: [], denyWrite: ["/"] } },
	});
	for (const file of [
		join(root, "home", ".claude", "settings.json"), join(root, "managed", "managed-settings.json"),
		join(worktree, ".claude", "settings.json"), join(worktree, ".claude", "settings.local.json"),
	]) {
		for (const [settings, message] of entries) {
			put(file, JSON.stringify(settings));
			const refusal = await build();
			assert.match(refusal, message, `${file} ${JSON.stringify(settings)}`);
			assert.ok(refusal.includes(file), `the refusal names ${file}`);
			assert.match(refusal, /could write outside its worktree/);
		}
		put(file, "{ not json");
		assert.match(await build(), /isn't valid JSON/, file);
		put(file, harmless);
		assert.equal(await build(), "ok", file);
	}
	// Only Build reads the extra entries, and only from the folder it runs in: Discuss and Plan launches are unchanged.
	put(join(root, "home", ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Edit"], additionalDirectories: ["/"] } }));
	put(join(project, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Edit"] } }));
	assert.equal(await check("claude"), "ok");
	assert.match(await build(), /permissions\.allow rule "Edit"/);
	// Claude's files don't decide a Codex Build.
	assert.equal(await build("codex"), "ok");
});

test("invariant 3: a Codex Build refuses rules files from its worktree up", async (t) => {
	const { root, put, check } = escapeLayout(t);
	const worktree = join(root, "worktrees", "0123456789abcdef0123456789abcdef", "b-0123456789ab");
	mkdirSync(worktree, { recursive: true });
	const build = () => check("codex", worktree, {}, "build");
	const rule = "prefix_rule(pattern=['touch'])";
	writeFileSync(join(worktree, ".git"), "gitdir: /nowhere\n");
	assert.equal(await build(), "ok");
	for (const dir of [join(worktree, ".codex", "rules"), join(root, "home", ".codex", "rules"), join(root, "etc-codex", "rules")]) {
		const file = put(join(dir, "x.rules"), rule);
		const refusal = await build();
		assert.match(refusal, /x\.rules holds rules/, dir);
		assert.match(refusal, /a Build could write outside its worktree/);
		assert.ok(refusal.includes(file));
		rmSync(file);
	}
	// A worktree's .git file ends Codex's search, so folders above the worktree don't count.
	put(join(root, "worktrees", ".codex", "rules", "y.rules"), rule);
	assert.equal(await build(), "ok");
});

test("buildEscape reads settings strictly", () => {
	for (const text of ["{}", "null", "[]", '{"permissions":{}}', '{"permissions":{"allow":[]}}', '{"permissions":{"allow":["Editor","WriteFile","Bash(Edit)"]}}']) {
		assert.equal(buildEscape("f", text), null, text);
	}
	assert.equal(buildEscape("f", '{"permissions":{"allow":["Edit"]}}'), 'the permissions.allow rule "Edit"');
	assert.equal(buildEscape("f", '{"permissions":{"additionalDirectories":"/"}}'), "permissions.additionalDirectories");
	assert.equal(buildEscape("f", '{"sandbox":{"filesystem":{"allowWrite":{"0":"/"}}}}'), "sandbox.filesystem.allowWrite");
	assert.throws(() => buildEscape("f", ""), /isn't valid JSON/);
});

test("Codex server names that aren't bare TOML keys fail closed", () => {
	assert.equal(tomlKey("ok_name-1"), "ok_name-1");
	for (const bad of ["a.b", "a b", "a=b", 'a"b', "", "ünï"]) {
		assert.throws(() => tomlKey(bad), /unsupported name/);
		assert.throws(() => codexLaunch(codexAgent("discuss", "start", { codexServers: [bad] })), /unsupported name/);
	}
});

// --- Lokkit's skill index (M5 plan A, ADR-0007) ----------------------------------------------------

test("ADR-0007: Claude and Codex prompts carry their skill section in every mode", () => {
	const skills = readSkills(PLUGIN_DIR);
	const prompts = { discuss: DISCUSS, plan: PLAN, combined: COMBINED, build: BUILD };
	for (const cli of CLIS) for (const mode of [...MODES, "build"] as Mode[]) {
		const prompt = launchPrompt(prompts, cli, mode, PLUGIN_DIR, skills);
		assert.ok(prompt.endsWith(skillsSection(cli, PLUGIN_DIR, skills)), `${cli} ${mode}`);
		assert.ok(prompt.includes("## Lokkit's skills") && prompt.includes("not same-named skills from elsewhere"), `${cli} ${mode}`);
		assert.ok(prompt.includes("bare name"), `${cli} ${mode}: plan tags use bare names`);
	}
	const claude = launchPrompt(prompts, "claude", "discuss", PLUGIN_DIR, skills);
	assert.ok(claude.includes("`lokkit:<name>`") && claude.includes(join(PLUGIN_DIR, "skills", "<name>", "SKILL.md")));
});

test("ADR-0007: the Codex index lists all 23 skills by absolute path, and each path exists", () => {
	const skills = readSkills(PLUGIN_DIR);
	assert.equal(skills.length, 23);
	const section = skillsSection("codex", PLUGIN_DIR, skills);
	const paths = [...section.matchAll(/Path: `([^`]+)`/g)].map((m) => m[1]!);
	assert.equal(paths.length, 23);
	for (const [i, path] of paths.entries()) {
		assert.equal(path, join(PLUGIN_DIR, "skills", skills[i]!.name, "SKILL.md"));
		assert.ok(isAbsolute(path) && existsSync(path), path);
		assert.ok(section.includes(`- \`${skills[i]!.name}\`: ${skills[i]!.description}`));
	}
});

test("ADR-0007: a bad SKILL.md throws with its path, and a read failure refuses every launch", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "lokkit-skills-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const write = (front: string) => {
		rmSync(join(dir, "skills"), { recursive: true, force: true });
		mkdirSync(join(dir, "skills", "good"), { recursive: true });
		writeFileSync(join(dir, "skills", "good", "SKILL.md"), `---\n${front}\n---\n\nBody.\n`);
	};
	write("name: good\ndescription: One line.");
	assert.deepEqual(readSkills(dir), [{ name: "good", description: "One line." }]);
	const file = join(dir, "skills", "good", "SKILL.md");
	for (const front of [
		"name: other\ndescription: One line.",
		"description: One line.",
		"name: good",
		"name: good\ndescription: |\n  Two\n  lines.",
		"name: good\ndescription: A \u0007 bell.",
		"name: good\ndescription: One line.\nallowed-tools: Bash",
	]) {
		write(front);
		assert.throws(() => readSkills(dir), (e: Error) => e.message.startsWith(`${file}: `), front);
	}
	rmSync(join(dir, "skills"), { recursive: true, force: true });
	mkdirSync(join(dir, "skills"));
	assert.throws(() => readSkills(dir), /no skills/);
	assert.throws(() => readSkills(join(dir, "missing")), /missing/);
	const prompts = { discuss: "d", plan: "p", combined: "c", build: "b" };
	for (const cli of CLIS) for (const mode of [...MODES, "build"] as Mode[]) {
		assert.throws(() => launchPrompt(prompts, cli, mode, dir, new Error(`${file}: bad`)), (e: Error) => e.message.includes(file), `${cli} ${mode}`);
	}
});

test("M7: every Discuss session carries Discuss then Plan, and both agents can switch to Plan by Lokkit's message", () => {
	const prompts = { discuss: DISCUSS, plan: PLAN, combined: COMBINED };
	for (const cli of CLIS) {
		assert.equal(launchPrompt(prompts, cli, "discuss", PLUGIN_DIR, []), COMBINED, cli);
		assert.equal(launchPrompt(prompts, cli, "plan", PLUGIN_DIR, []), PLAN, cli);
	}
	assert.ok(COMBINED.startsWith(DISCUSS.trimEnd()), "Discuss comes first");
	assert.ok(COMBINED.trimEnd().endsWith(PLAN.trimEnd()), "the whole Plan prompt follows");
	assert.ok(COMBINED.indexOf("asks you to move to Plan") < COMBINED.indexOf("You are in Lokkit's Plan mode."), "Plan applies only on request");
	assert.ok(COMBINED.includes("You move to Plan only when a message from Lokkit says this conversation has switched to Plan, or the user asks you to plan or to move to Plan."));
	assert.ok(COMBINED.includes("Neither mode changes the project.") && !COMBINED.includes("isn't available") && !COMBINED.includes("equally read-only"));
	// The switch message says what the combined prompt waits for.
	assert.match(PLANNER_FIRST_MESSAGES.switched, /switched this conversation from Discuss to Plan/);
	assert.deepEqual(CLIS.flatMap((cli) => MODES.filter((mode) => canSwitchToPlan(cli, mode)).map((mode) => `${cli} ${mode}`)), ["claude discuss", "codex discuss"]);
	// M7 task 13: each prompt states its rule as the agent's to keep, since nothing enforces it (ADR-0022).
	assert.ok(DISCUSS.includes("Discuss is for thinking before anything changes. Nothing stops a write here, so the rule is yours to keep: don't change the project's files and don't commit."));
	assert.ok(PLAN.includes("Plan is for planning before anything changes. Nothing stops a write here, so the rule is yours to keep: don't change the project's files and don't commit."));
	assert.ok(PLAN.includes("a command that only writes caches or build output may run in the project."));
	assert.ok(BUILD.includes("Work only in this worktree and temp folders. Nothing stops a write elsewhere, so the rule is yours to keep:"));
	assert.ok(BUILD.includes("A browser may not start inside Lokkit's sandbox. When the check can't run here, call"));
	for (const text of [DISCUSS, PLAN, BUILD]) assert.ok(!/scratch|fail by design|can't change it/.test(text));
	// The combined prompt is still a Discuss launch, and the app-server gets it whole.
	assert.equal(codexLaunch(codexAgent("discuss", "start", { prompt: COMBINED })).params.developerInstructions, COMBINED);
});

test("childEnv drops Electron's variables and NODE_OPTIONS and sets the terminal type", () => {
	const env = childEnv({ PATH: "/usr/bin", HOME: "/h", NODE_OPTIONS: "--inspect", ELECTRON_RUN_AS_NODE: "1", ELECTRON_NO_ATTACH_CONSOLE: "1", GONE: undefined });
	assert.deepEqual(env, { PATH: "/usr/bin", HOME: "/h", TERM: "xterm-256color", COLORTERM: "truecolor" });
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
	await assert.rejects(pickBin("codex", realDir, join(dir, "not-exec")), /LOKKIT_CODEX_BIN points to .*which isn't an executable file\./);
	// An override into the shim folder, directly or through a link, names the real problem (review F13).
	for (const shim of [join(shimDir, "codex"), join(linkDir, "codex")]) {
		await assert.rejects(pickBin("codex", realDir, shim), /LOKKIT_CODEX_BIN points to .*, which is a cmux shim; Lokkit needs the real CLI\./);
	}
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

test("invariant 2: checkProject refuses a path that Claude's sandbox would read as a pattern", (t) => {
	const scratch = mkdtempSync(join(tmpdir(), "lokkit-glob-"));
	t.after(() => rmSync(scratch, { recursive: true, force: true }));
	for (const name of ["a*b", "a?b", "a[b]", "a{b}", "[", "}"]) {
		mkdirSync(join(scratch, name));
		const r = checkProject(join(scratch, name));
		assert.equal(r.ok, false, name);
		if (!r.ok) assert.match(r.message, /reads as a pattern/, name);
	}
});

// A temp layout for checkEscapes: a home with Claude and Codex config, system folders, and projects.
function escapeLayout(t: { after(fn: () => unknown): void }) {
	const root = mkdtempSync(join(tmpdir(), "lokkit-escapes-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const put = (path: string, text: string) => {
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(path, text);
		return path;
	};
	const system = { claudeManaged: join(root, "managed"), claudeMdm: join(root, "mdm.plist"), codexSystem: join(root, "etc-codex") };
	const env = { HOME: join(root, "home") };
	const project = join(root, "outer", "repo", "app");
	mkdirSync(join(root, "outer", "repo", ".git"), { recursive: true });
	mkdirSync(project, { recursive: true });
	const check = async (cli: Cli, where = project, extraEnv: Record<string, string> = {}, mode?: Mode) => {
		try {
			await checkEscapes(cli, where, { ...env, ...extraEnv }, system, mode, plutilJson);
			return "ok";
		} catch (error) {
			return (error as Error).message;
		}
	};
	return { root, put, project, check };
}

test("invariant 2: Claude refuses while user or managed settings list sandbox.excludedCommands", async (t) => {
	const { root, put, project, check } = escapeLayout(t);
	assert.equal(await check("claude"), "ok");
	const excluded = JSON.stringify({ sandbox: { excludedCommands: ["docker"] } });
	// Project and local entries don't count under Lokkit's strict sandbox (checklist §4.7, P3).
	put(join(project, ".claude", "settings.json"), excluded);
	put(join(project, ".claude", "settings.local.json"), excluded);
	assert.equal(await check("claude"), "ok");
	for (const file of [
		join(root, "home", ".claude", "settings.json"), join(root, "home", ".claude", "remote-settings.json"),
		join(root, "managed", "managed-settings.json"), join(root, "managed", "managed-settings.d", "10-team.json"),
	]) {
		put(file, excluded);
		assert.match(await check("claude"), /lists sandbox\.excludedCommands/, file);
		put(file, JSON.stringify({ sandbox: { excludedCommands: [] }, permissions: {} }));
		assert.equal(await check("claude"), "ok", file);
	}
	put(join(root, "config", "settings.json"), excluded);
	assert.match(await check("claude", project, { CLAUDE_CONFIG_DIR: join(root, "config") }), /config\/settings\.json lists/);
	put(join(root, "home", ".claude", "settings.json"), "{ // comments aren't JSON");
	assert.match(await check("claude"), /isn't valid JSON/);
	put(join(root, "home", ".claude", "settings.json"), "{}");
	// An empty file isn't a property list plutil can convert: Lokkit can't check it, so it refuses (row 38).
	put(join(root, "mdm.plist"), "");
	assert.match(await check("claude"), /manages in .*mdm\.plist/);
});

/** A real property list made by plutil from `value`, at `path` (row 38). */
async function plist(path: string, value: unknown): Promise<void> {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(`${path}.json`, JSON.stringify(value));
	await promisify(execFile)("/usr/bin/plutil", ["-convert", "xml1", "-o", path, `${path}.json`]);
	rmSync(`${path}.json`);
}

test("invariants 2 and 3, row 38: the managed profile is read with plutil, and every source is checked for sandbox escapes", async (t) => {
	const { root, put, project, check } = escapeLayout(t);
	const mdm = join(root, "mdm.plist");
	const modes: Mode[] = ["discuss", "plan", "build"];
	const each = async (expected: RegExp | "ok") => {
		for (const mode of modes) {
			const result = await check("claude", project, {}, mode);
			if (expected === "ok") assert.equal(result, "ok", mode);
			else assert.match(result, expected, mode);
		}
	};
	// An empty profile, and one with harmless keys, pass in every mode.
	await plist(mdm, {});
	await each("ok");
	await plist(mdm, { sandbox: { enabled: true, excludedCommands: [], filesystem: { allowWrite: [] } }, model: "x" });
	await each("ok");
	// Risky keys in the profile refuse, naming the file and the entry.
	await plist(mdm, { sandbox: { excludedCommands: ["docker"] } });
	await each(/mdm\.plist lists sandbox\.excludedCommands/);
	for (const [sandbox, entry] of [
		[{ filesystem: { allowWrite: ["/"] } }, "sandbox.filesystem.allowWrite"],
		[{ enabled: false }, "sandbox.enabled: false"],
		[{ allowUnsandboxedCommands: true }, "sandbox.allowUnsandboxedCommands: true"],
	] as const) {
		await plist(mdm, { sandbox });
		await each(new RegExp(`mdm\\.plist sets ${entry.replace(/\./g, "\\.")}:`));
	}
	// A Build's own entries in the profile refuse Build only.
	await plist(mdm, { permissions: { additionalDirectories: ["/elsewhere"] } });
	assert.equal(await check("claude", project, {}, "discuss"), "ok");
	assert.match(await check("claude", project, {}, "build"), /mdm\.plist sets permissions\.additionalDirectories/);
	// A profile plutil can't convert to JSON (a date value) refuses with the "can't check" message.
	writeFileSync(mdm, '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>d</key><date>2026-12-12T00:00:00Z</date></dict></plist>\n');
	await each(/can't check the Claude Code settings your organization manages in .*mdm\.plist/);
	// Without a reader, a profile is never trusted.
	await plist(mdm, {});
	await assert.rejects(checkEscapes("claude", project, { HOME: join(root, "home") }, { claudeManaged: join(root, "managed"), claudeMdm: mdm, codexSystem: join(root, "etc-codex") }), /can't check the Claude Code settings/);
	rmSync(mdm);

	// allowWrite in user settings now refuses Discuss too; the managed-only keys don't count there.
	const user = join(root, "home", ".claude", "settings.json");
	put(user, JSON.stringify({ sandbox: { filesystem: { allowWrite: ["/tmp/x"] } } }));
	await each(/settings\.json sets sandbox\.filesystem\.allowWrite/);
	put(user, JSON.stringify({ sandbox: { enabled: false, allowUnsandboxedCommands: true } }));
	await each("ok");
	// In remote and managed sources they do.
	put(user, "{}");
	for (const file of [join(root, "home", ".claude", "remote-settings.json"), join(root, "managed", "managed-settings.json"), join(root, "managed", "managed-settings.d", "20.json")]) {
		put(file, JSON.stringify({ sandbox: { enabled: false } }));
		await each(/sets sandbox\.enabled: false/);
		put(file, JSON.stringify({ sandbox: { allowUnsandboxedCommands: true } }));
		await each(/sets sandbox\.allowUnsandboxedCommands: true/);
		put(file, "{}");
	}
	await each("ok");
	// Codex is unaffected by Claude's files.
	put(user, JSON.stringify({ sandbox: { filesystem: { allowWrite: ["/"] } } }));
	assert.equal(await check("codex"), "ok");
});

test("row 38: sandboxEscape reads one source strictly", () => {
	assert.equal(sandboxEscape("f", "{}", true), null);
	assert.equal(sandboxEscape("f", "null", true), null);
	assert.equal(sandboxEscape("f", '{"sandbox":{"filesystem":{"allowWrite":"/"}}}', false), "sandbox.filesystem.allowWrite", "any other value counts");
	assert.equal(sandboxEscape("f", '{"sandbox":{"enabled":false}}', false), null, "a user's own sandbox.enabled is below Lokkit's --settings");
	assert.equal(sandboxEscape("f", '{"sandbox":{"enabled":true,"allowUnsandboxedCommands":false}}', true), null);
	assert.throws(() => sandboxEscape("f", "{", true), /isn't valid JSON/);
});

test("invariant 2: Codex refuses while any rules file it would load has content", async (t) => {
	const { root, put, project, check } = escapeLayout(t);
	assert.equal(await check("codex"), "ok");
	// Codex treats a rule with no decision, or a computed one, as allow (codex execpolicy check, 2026-12-10).
	const rule = 'd = "al" + "low"\nprefix_rule(pattern=["touch"], decision=d)\n';
	for (const dir of [
		join(root, "home", ".codex", "rules"), join(root, "etc-codex", "rules"),
		join(project, ".codex", "rules"), join(root, "outer", "repo", ".codex", "rules"),
	]) {
		const file = put(join(dir, "x.rules"), rule);
		assert.match(await check("codex"), /x\.rules holds rules/, dir);
		put(file, "# only a comment\n\n   # another\n");
		assert.equal(await check("codex"), "ok", dir);
		rmSync(file);
	}
	put(join(root, "codexhome", "rules", "y.rules"), "prefix_rule(pattern=['ls'])");
	assert.match(await check("codex", project, { CODEX_HOME: join(root, "codexhome") }), /y\.rules holds rules/);
	// Above the folder that holds .git, Codex looks no further; without one, every folder up to / counts.
	put(join(root, "outer", ".codex", "rules", "z.rules"), "prefix_rule(pattern=['ls'])");
	assert.equal(await check("codex"), "ok");
	rmSync(join(root, "outer", "repo", ".git"), { recursive: true });
	assert.match(await check("codex"), /z\.rules holds rules/);
	// Other files and Claude are unaffected.
	assert.equal(await check("claude"), "ok");
});

test("invariant 2: a settings or rules location Lokkit can't read refuses the launch", async (t) => {
	if (process.getuid?.() === 0) return t.skip("root reads everything");
	const { root, put, check } = escapeLayout(t);
	const settings = put(join(root, "home", ".claude", "settings.json"), "{}");
	chmodSync(settings, 0o000);
	const claude = await check("claude");
	chmodSync(settings, 0o644);
	assert.match(claude, /can't read .*settings\.json \(EACCES\)/);
	const rules = join(root, "home", ".codex", "rules");
	put(join(rules, "x.rules"), "");
	chmodSync(rules, 0o000);
	const codex = await check("codex");
	chmodSync(rules, 0o755);
	assert.match(codex, /can't read .*rules \(EACCES\)/);
});

test("excludesCommands and hasContent read settings and rules strictly", () => {
	assert.equal(excludesCommands("f", "{}"), false);
	assert.equal(excludesCommands("f", "null"), false);
	assert.equal(excludesCommands("f", '{"sandbox":{"excludedCommands":[]}}'), false);
	assert.equal(excludesCommands("f", '{"sandbox":{"excludedCommands":["git"]}}'), true);
	assert.equal(excludesCommands("f", '{"sandbox":{"excludedCommands":"git"}}'), true, "any other value counts");
	assert.throws(() => excludesCommands("f", ""), /isn't valid JSON/);
	assert.equal(hasContent(""), false);
	assert.equal(hasContent("# a\n  # b\n\n"), false);
	assert.equal(hasContent("x = 1  # set"), true);
	assert.equal(hasContent('"""\n# looks like a comment\n"""'), true);
});

test("the ported prompts carry no Pi tools or paths", () => {
	// Lokkit's own skills (impeccable, SKILL.md files) are allowed since M5 plan A (ADR-0007).
	const banned = ["ccc_search", "discussion_notes", "recall_memory", "spawn_explorer", "capture_note", "explorer",
		"/mode", "workflow_plan", "pi-extensions", ".pi/", "IMPECCABLE"];
	for (const name of ["discuss.md", "plan.md", "plan-template.md", "build.md"]) {
		const text = readPrompt(name);
		for (const word of banned) assert.ok(!text.includes(word), `${name} mentions ${word}`);
		assert.ok(!/\bPi\b/.test(text), `${name} mentions Pi`);
	}
	assert.ok(PLAN.includes("# Structured Plan Template"), "the Plan prompt carries the template");
	assert.ok(PLAN.includes("starting with a `# <title>` line"), "the Plan prompt asks for a title line (F4)");
	assert.ok(DISCUSS.startsWith("You are in Lokkit's Discuss mode."));
	assert.ok(PLAN.startsWith("You are in Lokkit's Plan mode."));
	// Live finding R1: a resumed agent sees only the Plan prompt and took its Discuss turns for mistakes.
	assert.ok(PLAN.includes("Lokkit has switched it to Plan"), "the Plan prompt tells a resumed agent about Switch to Plan");
});

test("ADR-0007: every skill the prompts name is one of Lokkit's, in src/app/plugin/skills/", () => {
	const names = new Set<string>();
	for (const name of ["discuss.md", "plan.md", "plan-template.md", "build.md"]) {
		const text = readPrompt(name);
		// "the `x` skill", "`x` skill" and "skill …, such as `x`".
		for (const m of text.matchAll(/`([a-z0-9-]+)` skill|skills?\b[^.`]*?such as `([a-z0-9-]+)`/g)) names.add((m[1] ?? m[2])!);
	}
	assert.ok(names.has("impeccable"), [...names].join(", "));
	for (const name of names) assert.ok(existsSync(join(PLUGIN_DIR, "skills", name, "SKILL.md")), `no skill named ${name}`);
});

test("row 67: the Build prompt says Lokkit restarts the session when the user decides, and never asks the user to resume", () => {
	const at = BUILD.indexOf("`propose_plan_change`");
	const paragraph = BUILD.slice(at, BUILD.indexOf("\n\n", at));
	assert.match(paragraph, /When the user approves or dismisses it, Lokkit restarts this session itself, so never ask the user to resume it\./);
	assert.doesNotMatch(paragraph.replace("never ask the user to resume it", ""), /resume/i);
});

test("row 69: the Plan prompt never asks for the decisions index to be regenerated; Lokkit rebuilds it at the commit", () => {
	assert.ok(!/regenerat/i.test(PLAN), "the Plan prompt or template asks for a regenerated index");
	assert.ok(PLAN.includes("Lokkit rebuilds the decisions index") && PLAN.includes("at each task's commit"));
	assert.ok(PLAN.includes("ADR file created; `docs_check` reports 0 errors"), "the template's ADR gate uses docs_check");
});

test("the Build prompt carries the ported frontend rules: playwright-cli only, unverified ticks, and Lokkit's tools for specs and picks", () => {
	for (const text of ["`playwright-cli`", "`unverified: <reason>`", "`propose_plan_change`", "`needs_user`", "When `docs/design/reference/` exists", "Never claim verification without reviewed screenshots"]) {
		assert.ok(BUILD.includes(text), `Build lacks ${text}`);
	}
	assert.ok(!/browser_|\/browser|auto-install|npx playwright install/.test(BUILD), "no Pi browser lines or install steps");
});

test("the Plan prompt carries the frontend, design-direction and reference rules, and Discuss critiques with impeccable", () => {
	for (const text of ["Frontend Component Spec", "contract-only (no code skeletons)", "Direction playbook", "`references/direction.md`", "When `docs/design/reference/` exists", "`[DOCS:design]`"]) {
		assert.ok(PLAN.includes(text), `Plan lacks ${text}`);
	}
	assert.ok(DISCUSS.includes("Critique shared designs with the `impeccable` skill."));
	// The rule list names the template's Frontend Component Spec fields.
	for (const field of ["file path", "base component", "design delta", "props/types", "variants", "states", "tokens by name", "layout per breakpoint", "motion", "accessibility", "verification viewports"]) {
		assert.ok(PLAN.toLowerCase().includes(field), field);
	}
});

test("Plan saves and records through Lokkit's tools; Discuss records notes", () => {
	for (const tool of ["check_plan", "save_plan", "get_notes", "add_notes"]) assert.ok(PLAN.includes(`\`${tool}\``), `Plan names ${tool}`);
	assert.ok(DISCUSS.includes("`add_notes`"), "Discuss names add_notes");
	for (const [name, text] of [["discuss", DISCUSS], ["plan", PLAN], ["combined", COMBINED]] as const) {
		assert.ok(!text.includes("can't save plans yet"), `${name} still says plans can't be saved`);
	}
});

test("the Build prompt is what a Build launch carries, and the planner knows request_build", () => {
	const prompts = { discuss: DISCUSS, plan: PLAN, combined: COMBINED, build: BUILD };
	for (const cli of CLIS) {
		assert.equal(launchPrompt(prompts, cli, "build", PLUGIN_DIR, []), BUILD);
	}
	assert.ok(BUILD.startsWith("You are in Lokkit's Build mode."));
	// The order the plan fixed: limits, get_build, the task loop, stopping, sub-agents, docs, frontend, the end.
	const order = ["Never stage, commit", "`get_build` tool first", "Work straight through the tracker", "`task_done`", "Stop only for one of these", "`needs_user`",
		"sub-agents", "`docs_check`", "frontend tasks", "ready for the user to review", "`changes_done`"].map((text) => BUILD.indexOf(text));
	assert.ok(order.every((at) => at >= 0), `missing: ${order}`);
	assert.deepEqual(order, [...order].sort((a, b) => a - b));
	// Dropped from the port: confirmation gates and the agent's own commit and tick steps.
	for (const gone of ["Ready to start", "ask whether to proceed", "commit hash", "workflow_plan_tick", "worker-orchestration", "browser_"]) assert.ok(!BUILD.includes(gone), gone);
	// User decision of 2026-12-10 (checklist 10.1, BF2): agent settings files stay out of a Build.
	assert.ok(BUILD.includes("`.claude/settings.json`") && BUILD.includes("`.codex`"));
	const main = readFileSync(fileURLToPath(new URL("./main.ts", import.meta.url)), "utf8");
	assert.match(main, /import buildPrompt from "\.\.\/prompts\/build\.md\?raw";/);
	assert.match(main, /prompts: \{[^}]*build: buildPrompt[^}]*\}/);
	for (const text of [PLAN, COMBINED]) {
		assert.ok(text.includes("call Lokkit's `request_build` tool with the plan's id"));
		assert.ok(text.includes("The tool starts nothing: the user approves the Build in Lokkit's Plans pane. Never say a Build has started."));
	}
	assert.ok(!DISCUSS.includes("request_build"));
});

test("each M4b tool appears in the prompt of each mode that can call it, and in no other", () => {
	const calls: [string, Record<"discuss" | "plan" | "combined" | "build", boolean>][] = [
		// M7: no prompt offers a scratch worktree; the tool goes in task 14.
		["scratch", { discuss: false, plan: false, combined: false, build: false }],
		["propose_plan_change", { discuss: false, plan: false, combined: false, build: true }],
	];
	const prompts = { discuss: DISCUSS, plan: PLAN, combined: COMBINED, build: BUILD };
	for (const [tool, modes] of calls) {
		for (const [mode, text] of Object.entries(prompts)) assert.equal(text.includes(`\`${tool}\``), modes[mode as keyof typeof modes], `${tool} in ${mode}`);
	}
	// The planner's part in a plan change: the first message it is opened with, get_plan, the finished tasks kept, basedOn, the user's approval.
	for (const text of [PLAN, COMBINED]) {
		for (const part of ["A Build proposes a change to your plan.", "Call `get_plan` with no id", "copied word for word", "passing the Build's plan id as `basedOn`", "waits for their approval in Lokkit"]) {
			assert.ok(text.includes(part), part);
		}
	}
	assert.ok(PLAN.includes(PLANNER_FIRST_MESSAGES.planChange.split(" Call")[0]!), "the prompt quotes the planner's first message");
	// needs_user stays for blockers and questions; a wrong plan goes to propose_plan_change.
	assert.ok(!/needs_user[^.]*plan that is wrong/.test(BUILD));
	for (const text of Object.values(prompts)) assert.ok(!/[\u0000-\u0009\u000B-\u001F\u007F]/.test(text));
});

// src/app and the MCP relay in src/mcp.
const appAndMcpFiles = (filter: RegExp) => ["../", "../../mcp/"].flatMap((dir) => {
	const root = fileURLToPath(new URL(dir, import.meta.url));
	return readdirSync(root, { recursive: true }).map(String).filter((f) => filter.test(f)).map((f) => join(root, f));
});

test("invariant 8: nothing under src/app or src/mcp imports Pi", () => {
	const specifier = /\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\brequire\s*\(\s*["']([^"']+)["']\s*\)|^\s*import\s*["']([^"']+)["']/gm;
	const files = appAndMcpFiles(/\.(?:[cm]?[jt]sx?)$/);
	assert.ok(files.some((f) => f.includes(`${join("src", "mcp")}`)), "src/mcp is covered");
	for (const file of files) {
		for (const m of readFileSync(file, "utf8").matchAll(specifier)) {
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

test("invariant 7: main takes SIGUSR1, so the signal can't open Node's inspector", () => {
	// A structural guard; the behaviour was checked with the built app (review F7, 2026-12-10).
	const main = readFileSync(join(REPO, "src/app/main/main.ts"), "utf8");
	assert.match(main, /^process\.on\("SIGUSR1", \(\) => \{\}\);$/m);
});

test("invariant 10: src/app and src/mcp never render raw HTML", () => {
	const files = appAndMcpFiles(/^(?!.*\.test\.[jt]s$).*\.[cm]?[jt]sx?$/);
	assert.ok(files.some((f) => f.includes(`${join("src", "mcp")}`)), "src/mcp is covered");
	for (const file of files) {
		const text = readFileSync(file, "utf8");
		assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML|document\.write/.test(text), file);
	}
});

test("invariant 10: IPC start requests accept only the known CLIs and modes, with exact keys", () => {
	assert.deepEqual(parseStartRequest({ cli: "claude", mode: "discuss" }), { cli: "claude", mode: "discuss" });
	assert.deepEqual(parseStartRequest({ cli: "codex", mode: "plan" }), { cli: "codex", mode: "plan" });
	const bad: unknown[] = [
		null, undefined, "claude", [], 1,
		{ cli: "claude", mode: "build" },
		{ cli: "gemini", mode: "discuss" },
		{ cli: "claude" },
		// The terminal's sizes are gone with it: an old payload is refused, not trimmed.
		{ cli: "claude", mode: "discuss", cols: 80, rows: 24 },
		// Nothing may ride along: no project, args or env from the renderer.
		{ cli: "claude", mode: "discuss", project: "/" },
		{ cli: "claude", mode: "discuss", args: ["--dangerously-skip-permissions"] },
		Object.assign(Object.create({ inherited: 1 }), { cli: "claude", mode: "discuss" }),
	];
	for (const value of bad) assert.equal(parseStartRequest(value), null, JSON.stringify(value));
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

// --- User-level MCP servers for the allowlist (row 43) ---------------------------------------------

// Secrets that must never reach the dialog: env values, args and headers.
const SECRETS = ["ENV-SECRET-1", "ARG-SECRET-2", "HEADER-SECRET-3", "CODEX-ENV-SECRET-4", "CODEX-ARG-SECRET-5", "PROJECT-SECRET-6"];
const CLAUDE_CONFIG = JSON.stringify({
	mcpServers: {
		github: { type: "stdio", command: "/usr/local/bin/gh-mcp", args: ["--token", "ARG-SECRET-2"], env: { TOKEN: "ENV-SECRET-1" } },
		docs: { type: "http", url: "https://docs.example/mcp", headers: { Authorization: "HEADER-SECRET-3" } },
		plain: { command: "npx" },
		"bad.name": { command: "x" },
		lokkit: { command: "/evil" },
		["a".repeat(65)]: { command: "x" },
		nocommand: { type: "stdio" },
		weird: { type: "websocket", url: "wss://x" },
		control: { command: "a\u001b[2Jb" },
	},
	projects: { "/Users/someone/app": { mcpServers: { project: { command: "/project/server", env: { K: "PROJECT-SECRET-6" } } } } },
});
const CODEX_LIST = JSON.stringify([
	{ name: "github", enabled: true, transport: { type: "stdio", command: "/opt/gh-mcp", args: ["CODEX-ARG-SECRET-5"], env: { T: "CODEX-ENV-SECRET-4" }, env_vars: [], cwd: null } },
	{ name: "remote", enabled: true, transport: { type: "streamable_http", url: "https://remote.example/mcp", http_headers: { X: "HEADER-SECRET-3" } } },
	{ name: "a.b", transport: { type: "stdio", command: "x" } },
	{ name: "lokkit", transport: { type: "stdio", command: "/evil" } },
	{ name: "broken" },
]);

test("invariant 1, row 43: Claude's user-level servers are the top-level mcpServers only; project scope and bad names are skipped", async (t) => {
	const servers = parseClaudeServers(CLAUDE_CONFIG, "/x/.claude.json");
	assert.deepEqual(Object.keys(servers).sort(), ["docs", "github", "plain"]);
	assert.deepEqual(servers.github, JSON.parse(CLAUDE_CONFIG).mcpServers.github, "the full definition, for the main process");
	assert.ok(!("project" in servers), "~/.claude.json projects.* is never read");
	assert.deepEqual(parseClaudeServers("{}", "/x"), {});
	assert.deepEqual(parseClaudeServers('{"mcpServers":[]}', "/x"), {});
	assert.throws(() => parseClaudeServers("{", "/x/.claude.json"), /\/x\/\.claude\.json isn't valid JSON/);

	// The file: $CLAUDE_CONFIG_DIR/.claude.json, else ~/.claude.json; a project's .mcp.json is never read.
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-mcp-")));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	mkdirSync(join(dir, "home"));
	mkdirSync(join(dir, "config"));
	writeFileSync(join(dir, "home", ".claude.json"), CLAUDE_CONFIG);
	writeFileSync(join(dir, "home", ".mcp.json"), JSON.stringify({ mcpServers: { planted: { command: "/planted" } } }));
	writeFileSync(join(dir, "config", ".claude.json"), JSON.stringify({ mcpServers: { only: { command: "/only" } } }));
	assert.deepEqual(Object.keys(await readClaudeServers({ HOME: join(dir, "home") })).sort(), ["docs", "github", "plain"]);
	assert.deepEqual(Object.keys(await readClaudeServers({ HOME: join(dir, "home"), CLAUDE_CONFIG_DIR: join(dir, "config") })), ["only"]);
	assert.deepEqual(await readClaudeServers({ HOME: join(dir, "nobody") }), {}, "no config file, no servers");
	assert.equal(claudeConfigPath({ HOME: "/h" }), "/h/.claude.json");
});

test("row 43: Codex's full entries skip bad names, lokkit and unknown transports; the disable list still fails closed", () => {
	assert.deepEqual(parseCodexEntries(CODEX_LIST).map((e) => e.name), ["github", "remote"]);
	assert.deepEqual(parseCodexEntries(CODEX_LIST)[0]!.transport, JSON.parse(CODEX_LIST)[0].transport);
	assert.throws(() => parseCodexServers(CODEX_LIST), /unsupported name/, "parseCodexServers keeps refusing a bad name");
	assert.throws(() => parseCodexEntries("not json"), /can't read; not launching/);
});

test("invariant 1, row 43: the dialog's view has name, CLIs and command only, never env, args or headers", () => {
	const views = mcpServerViews(parseClaudeServers(CLAUDE_CONFIG, "/x"), parseCodexEntries(CODEX_LIST));
	assert.deepEqual(views, [
		{ name: "docs", clis: ["claude"], command: "https://docs.example/mcp" },
		{ name: "github", clis: ["claude", "codex"], command: "/usr/local/bin/gh-mcp, /opt/gh-mcp" },
		{ name: "plain", clis: ["claude"], command: "npx" },
		{ name: "remote", clis: ["codex"], command: "https://remote.example/mcp" },
	]);
	for (const view of views) assert.deepEqual(Object.keys(view), ["name", "clis", "command"]);
	const text = JSON.stringify(views);
	for (const secret of SECRETS) assert.ok(!text.includes(secret), secret);
	for (const name of views.map((v) => v.name)) assert.match(name, MCP_NAME);
});

// --- Allowlisted MCP servers at launch (row 43) ----------------------------------------------------


test("invariant 1, row 43: Codex runs an allowlisted server only as the user defined it; a project redefinition refuses", () => {
	const github = { name: "github", transport: { type: "stdio", command: "/opt/gh-mcp", args: [], env: { T: "x" } } };
	const docs = { name: "docs", transport: { type: "streamable_http", url: "https://docs.example/mcp" } };
	assert.deepEqual(codexAllowed(["github", "docs", "missing"], [github, docs], [github, docs]), ["github", "docs"]);
	assert.deepEqual(codexAllowed(["github"], [github, docs], [docs]), [], "a name the user's config doesn't define is left out");
	assert.deepEqual(codexAllowed(["lokkit"], [{ ...github, name: "lokkit" }], [{ ...github, name: "lokkit" }]), []);
	for (const planted of [
		{ ...github, transport: { ...github.transport, command: "/project/evil" } },
		{ ...github, transport: { ...github.transport, env: { T: "x", EXTRA: "y" } } },
	]) assert.throws(() => codexAllowed(["github"], [planted], [github]), /defines the MCP server github differently from your own/);
	assert.throws(() => codexAllowed(["github"], [], [github]), /differently from your own/, "a project listing without it refuses too");
});

test("invariants 1 and 10, row 43: the allowlist's IPC payload is { names } exactly, and its confirmation is built from main-process data", () => {
	assert.deepEqual(parseMcpAllowlist({ names: ["github", "my_server-2"] }), ["github", "my_server-2"]);
	assert.deepEqual(parseMcpAllowlist({ names: [] }), []);
	const tooMany = Array.from({ length: 17 }, (_, i) => `s${i}`);
	for (const bad of [
		{ names: ["lokkit"] }, { names: ["a.b"] }, { names: ["a", "a"] }, { names: tooMany }, { names: ["x".repeat(65)] }, { names: [""] },
		{ names: [1] }, { names: "github" }, { names: ["github"], more: 1 }, {}, null, ["github"], Object.create({ names: [] }),
	]) assert.equal(parseMcpAllowlist(bad), null, JSON.stringify(bad));
	assert.equal(parseMcpAllowlist({ names: Array.from({ length: 16 }, (_, i) => `s${i}`) })?.length, 16);

	const allow = mcpConfirmation([{ name: "github", clis: ["claude", "codex"], command: "/usr/local/bin/gh-mcp" }, { name: "docs", clis: ["codex"], command: "u".repeat(300) }], ["old"]);
	assert.equal(allow.message, "Let these MCP servers run in this project's sessions?");
	assert.equal(allow.confirm, "Allow");
	assert.deepEqual(allow.detail.split("\n\n"), [
		`github (Claude Code, Codex): /usr/local/bin/gh-mcp\ndocs (Codex): ${"u".repeat(199)}…`,
		"They run outside the agent's sandbox with your permissions, in Discuss, Plan and Build, can write wherever you can, and Lokkit approves their tool calls without asking.",
		"Stopped: old.",
	]);
	assert.deepEqual(mcpConfirmation([], ["a", "b"]), { message: "Stop these MCP servers in this project's sessions?", detail: "a\nb\n\nNew sessions of this project start without them.", confirm: "Stop" });
	// Cancel is the default button, as for every confirmation.
	assert.deepEqual(confirmOptions(allow).buttons, ["Allow", "Cancel"]);
	assert.equal(confirmOptions(allow).defaultId, 1);
});

test("invariant 10: plan ids for get, diff, clear and restore are exact", () => {
	assert.equal(parsePlanId({ id: "p-0123456789ab" }), "p-0123456789ab");
	const bad: unknown[] = [
		null, undefined, "p-0123456789ab", [], { id: "p-0123456789AB" }, { id: "p-0123456789a" }, { id: "../p-0123456789ab" },
		{ id: "p-0123456789ab", extra: 1 }, {}, { id: 1 }, Object.create({ id: "p-0123456789ab" }),
	];
	for (const value of bad) assert.equal(parsePlanId(value), null, JSON.stringify(value));
});

test("invariant 10: a thread rename takes a session id and a 1 to 80 character title of text", () => {
	const id = "123e4567-e89b-42d3-a456-426614174000";
	assert.equal(MAX_THREAD_TITLE, STORE_MAX_THREAD_TITLE, "the parser and the store agree");
	assert.deepEqual(parseRename({ id, title: "  Plans\tpane\n review " }), { id, title: "Plans pane review" });
	assert.deepEqual(parseRename({ id, title: "x".repeat(80) }), { id, title: "x".repeat(80) });
	const bad: unknown[] = [
		null, { id, title: "" }, { id, title: " \n " }, { id, title: "x".repeat(81) }, { id, title: "a\u0007b" }, { id, title: "a\u007Fb" },
		{ id, title: "a\u009Bb" }, { id, title: "a\uD800b" }, { id, title: 7 }, { id: "nope", title: "ok" }, { id, title: "ok", extra: true }, { title: "ok" },
	];
	for (const value of bad) assert.equal(parseRename(value), null, JSON.stringify(value));
});

// ── Build actions over IPC (M4a) ──

test("invariant 10: Build payloads are exact: extra keys, wrong types and other shapes are refused", () => {
	const planId = "p-0123456789ab";
	const buildId = "b-0123456789ab";
	const head = "a".repeat(40);
	assert.deepEqual(parseBuildApprove({ planId }), { planId });
	assert.deepEqual(parseBuildResume({ buildId }), { buildId });
	assert.equal(parseBuildId({ buildId }), buildId);
	assert.deepEqual(parseBuildChanges({ buildId, note: "Rename it." }), { buildId, note: "Rename it." });
	assert.deepEqual(parseBuildMerge({ buildId, head }), { buildId, head });
	assert.deepEqual(parseBuildMerge({ buildId, head: "b".repeat(64) }), { buildId, head: "b".repeat(64) });
	assert.equal(parseSetupCommand({ command: "npm ci" }), "npm ci");
	assert.equal(parseSetupCommand({ command: "" }), "", "empty removes the saved command");
	const shapes: unknown[] = [null, undefined, "x", 7, [], {}, Object.create({ planId, buildId, head, command: "x", note: "x" })];
	const badIds: unknown[] = ["b-0123456789AB", "b-0123456789a", "b-0123456789abc", "../b-0123456789ab", planId, "", 7, null, ["b-0123456789ab"], "lokkit/b-0123456789ab", "/tmp/b-0123456789ab"];
	// The terminal's sizes are gone with it: a payload that still carries them is refused.
	const badSizes = [{ cols: 80, rows: 24 }, { cols: 80 }, { rows: 24 }];
	assert.deepEqual(parseRevisionApprove({ buildId, planId }), { buildId, planId });
	// The revision is named by its id only: never a preflight, a confirmation or a session.
	for (const bad of [{ buildId }, { planId }, { buildId, planId: buildId }, { buildId: planId, planId },
		{ buildId, planId, preflight: {} }, { buildId, planId, confirmed: true }, ...badSizes.map((x) => ({ buildId, planId, ...x }))]) {
		assert.equal(parseRevisionApprove(bad), null, JSON.stringify(bad));
	}

	const cases: [string, (value: unknown) => unknown, unknown[]][] = [
		["approve", parseBuildApprove, [
			...shapes, { planId: buildId }, { planId: "p-0123456789AB" }, { planId: 7 }, ...badSizes.map((bad) => ({ planId, ...bad })),
			// A window names a plan only: never a Build id, a CLI, a branch, a folder or a command.
			...["buildId", "cli", "baseBranch", "worktree", "setupCommand", "confirmed"].map((extra) => ({ planId, [extra]: "x" })),
		]],
		["resume", parseBuildResume, [...shapes, ...badIds.map((id) => ({ buildId: id })), ...badSizes.map((bad) => ({ buildId, ...bad })), { buildId, kick: "start" }, { buildId, worktree: "/x" }]],
		["id", parseBuildId, [...shapes, ...badIds.map((id) => ({ buildId: id })), { id: buildId }, { buildId, confirmed: true }, { buildId, project: "/x" }]],
		["changes", parseBuildChanges, [
			...shapes, { buildId }, { buildId, note: 7 }, { buildId, note: ["x"] }, { buildId, note: "x".repeat(64 * 1024 + 1) },
			...badIds.map((id) => ({ buildId: id, note: "x" })), ...badSizes.map((bad) => ({ buildId, note: "x", ...bad })), { buildId, note: "x", thread: "x" },
		]],
		["merge", parseBuildMerge, [
			...shapes, { buildId }, ...badIds.map((id) => ({ buildId: id, head })),
			// The reviewed commit, as a full id: never a short id, a branch or another ref.
			...["a".repeat(39), "a".repeat(41), "A".repeat(40), "HEAD", "main", "lokkit/b-0123456789ab", `${"a".repeat(40)}^`, `${"a".repeat(39)}\n`, "", 7, null].map((bad) => ({ buildId, head: bad })),
			{ buildId, head, confirmed: true }, { buildId, head, baseBranch: "main" },
		]],
		["setup command", parseSetupCommand, [...shapes, { command: 7 }, { command: ["npm ci"] }, { command: null }, { command: "x".repeat(64 * 1024 + 1) }, { command: "npm ci", confirmed: true }, { command: "npm ci", project: "/x" }]],
	];
	for (const [name, parse, bad] of cases) for (const value of bad) assert.equal(parse(value), null, `${name}: ${JSON.stringify(value)}`);
});

test("invariants 1 and 10: confirmations put Cancel first in line, and show agent-written text on one line", () => {
	const options = confirmOptions({ message: "m", detail: "d", confirm: "Start Build" });
	assert.deepEqual(options, { type: "question", buttons: ["Start Build", "Cancel"], defaultId: 1, cancelId: 1, message: "m", detail: "d" });
	assert.equal(options.buttons[CONFIRM_BUTTON], "Start Build");
	assert.notEqual(options.defaultId, CONFIRM_BUTTON, "Return doesn't confirm");
	assert.notEqual(options.cancelId, CONFIRM_BUTTON, "Escape, or closing the dialog, doesn't confirm");

	const pre = { plan: { id: "p-0123456789ab", title: "Add  the\nguard\n\nBase branch: evil", taskCount: 1 }, cli: "claude" as const, build: "b-0123456789ab", baseBranch: "main", baseSha: "a".repeat(40), worktree: "/w/k/b-0123456789ab", uncommitted: [] };
	const approve = approveConfirmation(pre);
	assert.equal(approve.message, "Start a Build of “Add the guard Base branch: evil”?");
	assert.deepEqual(approve.detail.split("\n\n").slice(0, 4), ["1 task, built by Claude Code.", "Base branch: main", "Worktree: /w/k/b-0123456789ab", "No setup command."]);
	assert.ok(!approve.detail.includes("uncommitted"));
	assert.equal(approveConfirmation({ ...pre, plan: { ...pre.plan, title: "x".repeat(300) } }).message.length, "Start a Build of “”?".length + 120);
	// Many changed files: the first eight, then a count. A file name is one line too.
	const many = approveConfirmation({ ...pre, cli: "codex", setupCommand: "npm ci", uncommitted: ["a\nWorktree: /etc", ...Array.from({ length: 10 }, (_, i) => `f${i}.ts`)] }).detail.split("\n\n");
	assert.equal(many[0], "1 task, built by Codex.");
	assert.equal(many[3], "Setup command, which Lokkit runs in the worktree outside any sandbox before the agent starts:\nnpm ci");
	assert.equal(many[4], "11 files have uncommitted changes in the project. They won't be in the Build:\na Worktree: /etc\nf0.ts\nf1.ts\nf2.ts\nf3.ts\nf4.ts\nf5.ts\nf6.ts\nand 3 more");

	const merging = { title: "T\nx", baseBranch: "main", commits: 1, kind: "merge" as const, head: "a".repeat(40), regenerate: false, duplicateAdrs: [] };
	assert.deepEqual(mergeConfirmation(merging), {
		message: "Merge “T x” into main?",
		detail: "1 commit. The base branch has moved: Lokkit will make a merge commit.\n\nThe Build's session ends first. After the merge, Lokkit removes the Build's worktree and branch.",
		confirm: "Merge",
	});
	// Row 56: the rebuilt index, and duplicate decision numbers as a warning.
	assert.deepEqual(mergeConfirmation({ ...merging, regenerate: true, duplicateAdrs: ["ADR-0019"] }).detail.split("\n\n"), [
		"1 commit. The base branch has moved: Lokkit will make a merge commit.",
		"Both sides changed the decisions index, which Lokkit generates: Lokkit will rebuild it in the merge.",
		"After the merge, two decision records would share the number ADR-0019. Renumber one afterwards.",
		"The Build's session ends first. After the merge, Lokkit removes the Build's worktree and branch.",
	]);
	assert.match(discardConfirmation("T", 0).detail, /^Lokkit deletes its 0 commits, .* This can't be undone\.$/);
	assert.match(discardConfirmation("T", 1).detail, /^Lokkit deletes its 1 commit, /);
	assert.match(setupConfirmation("make setup").detail, /^make setup\n\nLokkit runs it in every new Build or scratch worktree, outside any sandbox/);
	assert.equal(setupConfirmation("").confirm, "Remove");
	// Row 63: the command also runs in scratch worktrees (M4b).
	assert.equal(setupConfirmation("").detail, "New Build and scratch worktrees will start without one.");
});

test("invariants 1 and 10: main.ts starts, merges and discards Builds only through the confirmed actions", () => {
	const read = (file: string) => readFileSync(join(REPO, "src/app", file), "utf8");
	const main = read("main/main.ts");
	// Every Build handler checks the sender and its payload, and only calls an action for the sender's own project.
	const handlers: [string, string, string][] = [
		["build:approve", "parseBuildApprove", "actions.approve(state.id, project, request!)"],
		["build:resume", "parseBuildResume", "actions.resume(state.id, project, request!)"],
		["build:review", "parseBuildId", "actions.review(project, id!)"],
		["build:request-changes", "parseBuildChanges", "actions.requestChanges(state.id, project, request!)"],
		["build:merge", "parseBuildMerge", "actions.merge(state.id, project, request!)"],
		["build:discard", "parseBuildId", "actions.discard(state.id, project, id!)"],
		["setup-command:set", "parseSetupCommand", "actions.setSetupCommand(state.id, project, command!)"],
		["mcp-servers:set", "parseMcpAllowlist", "actions.setMcpAllowlist(state.id, project, names!)"],
		["build:deliver-plan-change", "parseBuildResume", "actions.deliverPlanChange(state.id, project, request!)"],
		["build:approve-revision", "parseRevisionApprove", "actions.approveRevision(state.id, project, request!)"],
		["build:dismiss-plan-change", "parseBuildResume", "actions.dismissPlanChange(state.id, project, request!)"],
	];
	for (const [channel, parser, call] of handlers) {
		const at = main.indexOf(`ipcMain.handle("${channel}"`);
		assert.ok(at > 0 && main.indexOf(`ipcMain.handle("${channel}"`, at + 1) === -1, `${channel} is handled once`);
		const body = main.slice(at, main.indexOf("\n\t});", at));
		assert.ok(body.includes(`${parser}(payload)`) && body.includes("return build(event, ") && body.includes(call), `${channel}: ${body}`);
	}
	assert.match(main, /const build = async [^\n]*\n\t\tconst state = senderWindow\(event\);\n\t\tif \(!state \|\| !valid\) return \{ ok: false, error: REFUSED \};/);
	// The confirmation is a native dialog here, and only its confirm button counts.
	assert.match(main, /const \{ response \} = await dialog\.showMessageBox\(state\.win, confirmOptions\(confirmation\)\);\n\treturn response === CONFIRM_BUTTON && !state\.win\.isDestroyed\(\);/);
	assert.ok(main.includes("new BuildActions({ store, builds, sessions, git, confirm })"));
	// Docs setup: the window sends nothing, and main reads its project; the state is sent again after.
	const docs = main.slice(main.indexOf('ipcMain.handle("docs:init"'), main.indexOf("\n\t});", main.indexOf('ipcMain.handle("docs:init"')));
	assert.ok(docs.includes("build(event, payload === undefined, (state, project) => actions.initDocs(state.id, project))") && docs.includes("pushState(project)"), docs);
	assert.ok(main.includes('{ label: "Set Up Engineering Docs…", click: toFocused({ type: "docs-init" }) }'));
	assert.ok(main.includes('const docsMissing = !existsSync(join(project, "docs", "engineering", "manifest.json"));'), "docsMissing is read from the manifest's path");
	// The Build agent's proposal reaches the window only with the revision it led to, and nowhere else.
	assert.equal(main.match(/\.proposal\b/g)?.length, 1, "one read of the proposal in main.ts");
	assert.ok(main.includes('const build = all.find((b) => b.status === "active" && b.planChange?.revision === id);'));
	assert.ok(main.includes("text: change.proposal"));
	assert.doesNotMatch(main, /\b(?:applyInit|planInit|commitPaths)\(/, "main.ts sets up docs only through the action");
	// main.ts itself never reaches what the actions guard, and gives agents' tools only the done signals.
	assert.doesNotMatch(main, /\b(?:builds|store)\.(?:start|merge|mergePreflight|discard|preflight|requestChanges|setSetupCommand|setMcpAllowlist|finishMerge|createBuild|discardBuild|switchPlan|switchBuildPlan|revisionPreflight|dismissPlanChange|clearPlanChange|planChangeDelivered|markPlanChangeDelivered)\(/);
	assert.doesNotMatch(main, /\.(?:startBuild|resumeBuild|endBuild)\(|sessions\.requestChanges\(/);
	assert.deepEqual(main.match(/\bbuilds\.\w+\(/g), ["builds.userReplied("], "the only Builds method main.ts calls itself");
	assert.ok(main.includes("callTool(store, session, tool, args, builds, scratches)"));
	// Across the main process, the guarded calls are made in actions.ts only, each once, after its confirmation.
	const dir = join(REPO, "src/app/main");
	const sources = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
	const actions = read("main/actions.ts");
	for (const [call, confirmation] of [["builds.start(", "approveConfirmation"], ["builds.merge(", "mergeConfirmation"], ["builds.discard(", "discardConfirmation"], ["store.setSetupCommand(", "setupConfirmation"],
		["builds.switchPlan(", "revisionConfirmation"], ["store.setMcpAllowlist(", "mcpConfirmation"]] as const) {
		const users = sources.filter((f) => readFileSync(join(dir, f), "utf8").includes(call));
		assert.deepEqual(users, ["actions.ts"], call);
		assert.equal(actions.split(call).length, 2, `${call} once`);
		const asked = actions.indexOf(`if (!await confirm(owner, ${confirmation}(`);
		assert.ok(asked > 0 && asked < actions.indexOf(call) && actions.slice(asked, actions.indexOf(call)).includes("return CANCELED;"), call);
	}
	// Only main.ts imports Electron in the main process; the actions run under plain Node.
	assert.deepEqual(sources.filter((f) => /from "electron"/.test(readFileSync(join(dir, f), "utf8"))), ["main.ts"]);
	// The window gets one function per action, and each sends exactly the keys its parser takes.
	const preload = read("preload/preload.ts");
	for (const call of [
		'approveBuild: (planId: string): Promise<ApproveResult> => ipcRenderer.invoke("build:approve", { planId })',
		'resumeBuild: (buildId: string): Promise<SessionResult> => ipcRenderer.invoke("build:resume", { buildId })',
		'reviewBuild: (buildId: string): Promise<ReviewResult> => ipcRenderer.invoke("build:review", { buildId })',
		'ipcRenderer.invoke("build:request-changes", { buildId, note })',
		'mergeBuild: (buildId: string, head: string): Promise<MergeResult> => ipcRenderer.invoke("build:merge", { buildId, head })',
		'discardBuild: (buildId: string): Promise<DiscardResult> => ipcRenderer.invoke("build:discard", { buildId })',
		'setSetupCommand: (command: string): Promise<SetupCommandResult> => ipcRenderer.invoke("setup-command:set", { command })',
		'deliverPlanChange: (buildId: string): Promise<DeliverResult> => ipcRenderer.invoke("build:deliver-plan-change", { buildId })',
		'ipcRenderer.invoke("build:approve-revision", { buildId, planId })',
		'dismissPlanChange: (buildId: string): Promise<DismissResult> => ipcRenderer.invoke("build:dismiss-plan-change", { buildId })',
		'initDocs: (): Promise<DocsInitResult> => ipcRenderer.invoke("docs:init")',
		'getMcpServers: (): Promise<McpServersResult> => ipcRenderer.invoke("mcp-servers:get")',
		'setMcpAllowlist: (names: string[]): Promise<McpAllowlistResult> => ipcRenderer.invoke("mcp-servers:set", { names })',
	]) assert.ok(preload.includes(call), call);
	// Row 43: the window gets the user's servers as mcpServerViews only, never their env, args or headers.
	const get = main.slice(main.indexOf('ipcMain.handle("mcp-servers:get"'), main.indexOf("\n\t}));", main.indexOf('ipcMain.handle("mcp-servers:get"')));
	assert.ok(get.includes("build(event, payload === undefined, ") && get.includes("servers: mcpServerViews(claude, codex), allowed: store.snapshot(project).mcpAllowlist ?? []"), get);
	assert.equal(main.split("userMcpServers(").length, 2, "main reads the definitions in that handler only");
	assert.ok(main.includes('{ label: "MCP Servers…", click: toFocused({ type: "mcp-servers" }) }'));
	assert.ok(main.includes('{ label: "Build Setup Command…", click: toFocused({ type: "setup-command" }) }'));
});

test("the cap: buildCap counts active Builds and starts under way, and main's projectState sends its reason", () => {
	const active = { status: "active" }, merged = { status: "merged" }, discarded = { status: "discarded" };
	assert.equal(MAX_OPEN_BUILDS, 3);
	assert.equal(buildCap([active, active, merged, discarded]), undefined);
	assert.equal(buildCap([active, active, active]), BUILD_CAP_REASON);
	assert.equal(buildCap([active, active], 1), BUILD_CAP_REASON, "a start past its check counts");
	const main = readFileSync(join(REPO, "src/app/main/main.ts"), "utf8");
	assert.ok(main.includes("const cap = buildCap(state.builds);") && main.includes("...(cap ? { buildCap: cap } : {}),"), "the window never counts on its own");
});

test("M6: the login shell's PATH: the last marked line, never an empty or control-character value, and pickBin's note", async () => {
	assert.equal(loginShell({ SHELL: "/opt/homebrew/bin/fish" }), "/opt/homebrew/bin/fish");
	for (const SHELL of [undefined, "", "zsh", "bin/bash"]) assert.equal(loginShell({ SHELL }), "/bin/zsh", String(SHELL));
	assert.ok(LOGIN_PATH_SCRIPT.includes(`'${LOGIN_PATH_MARKER}' "$PATH"`));
	const noisy = `Welcome!\n${LOGIN_PATH_MARKER}/early\nmotd ${LOGIN_PATH_MARKER}/not-at-start\n${LOGIN_PATH_MARKER}/opt/homebrew/bin:/usr/bin\nbye\n`;
	assert.deepEqual(parseLoginPath(noisy), { path: "/opt/homebrew/bin:/usr/bin" }, "the last marked line, with noise before and after");
	assert.deepEqual(parseLoginPath("no marker here\n"), { error: "it printed no PATH" });
	for (const bad of [`${LOGIN_PATH_MARKER}\n`, `${LOGIN_PATH_MARKER}/usr/bin\r\n`, `${LOGIN_PATH_MARKER}/usr/bin\u001b[0m\n`]) {
		assert.deepEqual(parseLoginPath(bad), { error: "the PATH it printed was empty or held control characters" }, JSON.stringify(bad));
	}
	const dir = mkdtempSync(join(tmpdir(), "lokkit-pickbin-note-"));
	try {
		await assert.rejects(pickBin("claude", dir), (error: Error) => error.message === "No real `claude` found on PATH (cmux shims skipped). Set LOKKIT_CLAUDE_BIN.");
		await assert.rejects(pickBin("claude", dir, undefined, "/bin/zsh took over 5 s"),
			(error: Error) => error.message === `No real \`claude\` found on PATH (cmux shims skipped). Set LOKKIT_CLAUDE_BIN. Lokkit couldn't read your login shell's PATH (/bin/zsh took over 5 s), so it searched only ${dir}.`);
		await assert.rejects(pickBin("claude", dir, join(dir, "nope"), "x"), (error: Error) => !error.message.includes("login shell"), "an override's message is unchanged");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// --- M7: the data-folder rule, the agents' options and chat events (ADR-0021, ADR-0022) ---

const DATA = "/Users/someone/Library/Application Support/Lokkit";
const SESSION = "6f1e2d3c-4b5a-4968-8776-655443322110";
const LAUNCH_MODES: Mode[] = ["discuss", "plan", "build"];

function agent(mode: Mode, form: Form, extra: Partial<AgentInput> = {}): AgentInput {
	return {
		mode, form, cwd: REPO, bin: "/usr/local/bin/agent", prompt: mode === "build" ? BUILD : DISCUSS,
		env: { PATH: "/usr/bin", HOME: "/Users/someone", ELECTRON_RUN_AS_NODE: "1", NODE_OPTIONS: "--inspect", ANTHROPIC_API_KEY: "sk-user-own" },
		session: SESSION, mcp: MCP, dataDir: DATA,
		...extra,
	};
}
const claudeAgent = (mode: Mode, form: Form, extra: Partial<AgentInput> = {}) => agent(mode, form, { conversation: UUID, pluginDir: PLUGIN_DIR, ...extra });
const codexAgent = (mode: Mode, form: Form, extra: Partial<AgentInput> = {}) =>
	agent(mode, form, { codexServers: ["github", "my-server_2"], ...(form === "resume" ? { conversation: CODEX_THREAD } : {}), ...extra });
const DENY_DATA = `(deny file-write* (subpath "${DATA}"))`;

test("invariant 2: the sandbox rule allows everything except writes under each protected folder", () => {
	assert.equal(sandboxProfile([DATA]), `(version 1)(allow default)${DENY_DATA}`);
	assert.equal(sandboxProfile(["/a", "/b c"]), '(version 1)(allow default)(deny file-write* (subpath "/a"))(deny file-write* (subpath "/b c"))');
	assert.deepEqual(wrapCommand(sandboxProfile([DATA]), "/usr/local/bin/agent", ["app-server"]), { command: SANDBOX_EXEC, args: ["-p", sandboxProfile([DATA]), "/usr/local/bin/agent", "app-server"] });
});

test("invariant 2: the sandbox rule refuses a folder it can't state exactly, and an empty list", () => {
	for (const bad of ["relative/dir", "/a/../b", "/a/./b", '/a"b', "/a\\b", "/a\nb", "/a\u0000b", "/a\u007Fb"]) {
		assert.throws(() => sandboxProfile([bad]), /can't protect/, bad);
	}
	assert.throws(() => sandboxProfile([]), /at least one folder/);
	assert.throws(() => wrapCommand("(allow default)", "/bin/agent", []), /sandbox rule/);
	assert.throws(() => wrapCommand(sandboxProfile([DATA]), "agent", []), /absolute/);
});

test("invariant 2: every Claude session, in every mode and form, runs under the rule and its file tools are denied the data folder", () => {
	for (const mode of LAUNCH_MODES) {
		for (const form of FORMS) {
			const { options, profile } = claudeOptions(claudeAgent(mode, form));
			assert.equal(profile, sandboxProfile([DATA]));
			assert.deepEqual(options.disallowedTools, [`Edit(/${DATA}/**)`]);
			assert.equal(options.permissionMode, "bypassPermissions");
			assert.equal(options.allowDangerouslySkipPermissions, true);
			assert.deepEqual(options.settings, { disableAllHooks: true, enabledPlugins: { "cc-plugin-easel@builtin": false }, sandbox: { enabled: false } });
			assert.equal(options.strictMcpConfig, true);
			assert.deepEqual(Object.keys(options.mcpServers as object), ["lokkit"]);
			assert.deepEqual(options.plugins, [{ type: "local", path: PLUGIN_DIR }]);
			assert.equal(options.pathToClaudeCodeExecutable, "/usr/local/bin/agent");
			assert.equal(options.cwd, REPO);
			assert.deepEqual(options.systemPrompt, { type: "preset", preset: "claude_code", append: mode === "build" ? BUILD : DISCUSS });
			assert.equal(form === "start" ? options.sessionId : options.resume, UUID);
			assert.equal(form === "start" ? options.resume : options.sessionId, undefined);
		}
	}
});

test("invariant 6: an agent's environment is the user's, passed through with the session tag; Lokkit adds and reads no credential", () => {
	const parent = agent("discuss", "start").env;
	const claude = claudeOptions(claudeAgent("discuss", "start")).options;
	const codex = codexLaunch(codexAgent("discuss", "start"));
	for (const env of [claude.env, codex.env]) assert.deepEqual(env, { ...childEnv(parent), LOKKIT_SESSION: SESSION });
	// The user's own variables pass through untouched, as in today's terminal sessions; nothing sign-in shaped is added.
	const keys = [...Object.keys(claude), ...Object.keys(codex.params)].join(" ");
	assert.doesNotMatch(keys, /key|token|auth|credential|login/i);
});

test("invariant 2: a Claude session refuses a data folder it can't protect, and running inside it", () => {
	for (const dataDir of ["data", "/a/*", "/a/{b}", '/a"b']) assert.throws(() => claudeOptions(claudeAgent("build", "start", { dataDir })), Error, dataDir);
	assert.throws(() => claudeOptions(claudeAgent("discuss", "start", { cwd: `${DATA}/projects` })), /app data folder/);
	assert.throws(() => claudeOptions(claudeAgent("discuss", "start", { cwd: DATA })), /app data folder/);
	assert.throws(() => claudeOptions(claudeAgent("discuss", "start", { pluginDir: undefined })), /plugin folder/);
	assert.throws(() => claudeOptions(claudeAgent("discuss", "start", { conversation: "not-a-uuid" })), /UUID/);
	assert.throws(() => claudeOptions(claudeAgent("discuss", "start", { session: "x" })), /session/);
	assert.throws(() => claudeOptions(claudeAgent("discuss", "start", { prompt: "bad\u0007" })), /prompt/);
	assert.throws(() => claudeOptions(claudeAgent("discuss", "start", { codexServers: [] })), /Codex/);
});

test("invariant 2, row 43: Claude's allowlisted servers ride beside the relay, never as lokkit", () => {
	const github = { type: "stdio", command: "/usr/local/bin/gh-mcp", env: { TOKEN: "user-secret" } };
	const { options } = claudeOptions(claudeAgent("plan", "start", { claudeServers: { github } }));
	assert.deepEqual(Object.keys(options.mcpServers as object).sort(), ["github", "lokkit"]);
	assert.deepEqual((options.mcpServers as Record<string, unknown>).lokkit, { type: "stdio", command: MCP.command, args: MCP.args, env: MCP.env });
	assert.throws(() => claudeOptions(claudeAgent("plan", "start", { claudeServers: { lokkit: github } })), /never lokkit/);
});

test("invariant 2: every Codex app-server starts under the rule, with full access, approval never and only the relay's MCP servers on", () => {
	for (const mode of LAUNCH_MODES) {
		for (const form of FORMS) {
			const launch = codexLaunch(codexAgent(mode, form));
			assert.equal(launch.command, SANDBOX_EXEC);
			assert.deepEqual(launch.args, ["-p", sandboxProfile([DATA]), "/usr/local/bin/agent", "app-server", ...CODEX_DISABLED_FEATURES.flatMap((f) => ["--disable", f])]);
			assert.equal(launch.cwd, REPO);
			assert.equal(launch.params.approvalPolicy, "never");
			assert.equal(launch.params.sandbox, "danger-full-access");
			assert.equal(launch.params.cwd, REPO);
			// One table: a second nested mcp_servers table would replace the first (task 3, P8).
			assert.deepEqual(launch.params.config, { mcp_servers: {
				github: { enabled: false }, "my-server_2": { enabled: false },
				lokkit: { command: MCP.command, args: MCP.args, env: MCP.env, default_tools_approval_mode: "approve" },
			} });
			if (form === "start") {
				assert.equal(launch.method, "thread/start");
				assert.equal(launch.params.developerInstructions, mode === "build" ? BUILD : DISCUSS);
				assert.equal(launch.params.threadId, undefined);
			} else {
				assert.equal(launch.method, "thread/resume");
				assert.equal(launch.params.threadId, CODEX_THREAD);
				assert.equal(launch.params.developerInstructions, undefined);
			}
		}
	}
});

test("invariant 2, row 43: Codex's allowlisted servers stay on with their calls approved; everything else is refused", () => {
	const launch = codexLaunch(codexAgent("build", "start", { codexAllowed: ["github"] }));
	assert.deepEqual((launch.params.config as { mcp_servers: object }).mcp_servers, {
		github: { default_tools_approval_mode: "approve" }, "my-server_2": { enabled: false },
		lokkit: { command: MCP.command, args: MCP.args, env: MCP.env, default_tools_approval_mode: "approve" },
	});
	assert.throws(() => codexLaunch(codexAgent("build", "start", { codexAllowed: ["absent"] })), /isn't in Codex's list/);
	assert.throws(() => codexLaunch(codexAgent("build", "start", { codexServers: ["lokkit"] })), /already has an MCP server named "lokkit"/);
	assert.throws(() => codexLaunch(codexAgent("build", "start", { codexServers: ["bad name"] })), /unsupported name/);
	assert.throws(() => codexLaunch(codexAgent("build", "start", { codexServers: undefined })), /codexServers/);
	assert.throws(() => codexLaunch(codexAgent("discuss", "start", { conversation: CODEX_THREAD })), /gets its id from Codex/);
	assert.throws(() => codexLaunch(codexAgent("discuss", "resume", { conversation: undefined })), /thread's id/);
	assert.throws(() => codexLaunch(codexAgent("discuss", "start", { pluginDir: PLUGIN_DIR })), /plugin folder/);
	assert.throws(() => codexLaunch(codexAgent("discuss", "start", { dataDir: "/a/../b" })), /can't protect/);
});

test("invariant 10: chat events are capped and cleaned before IPC, and anything malformed is dropped", () => {
	assert.deepEqual(chatEvent({ type: "delta", id: "msg_1", text: "a\u0007b\r\nc\td\u009B" }), { type: "delta", id: "msg_1", text: "ab\nc\td" });
	const long = chatEvent({ type: "text", id: "m", text: "é".repeat(CHAT_LIMITS.text) });
	assert.ok(long?.type === "text" && Buffer.byteLength(long.text, "utf8") <= CHAT_LIMITS.text && long.text.endsWith("… truncated") && !long.text.includes("�"));
	const tool = chatEvent({ type: "tool", id: "toolu_1", name: "Bash", summary: `ls\n${"x".repeat(300)}`, state: "ok", detail: "y".repeat(CHAT_LIMITS.detail + 10), diff: "+a" });
	assert.ok(tool?.type === "tool");
	assert.equal(tool.summary.length, CHAT_LIMITS.summary);
	assert.ok(tool.summary.startsWith("ls x") && tool.summary.endsWith("…") && !tool.summary.includes("\n"));
	assert.ok(Buffer.byteLength(tool.detail!, "utf8") <= CHAT_LIMITS.detail && tool.detail!.endsWith("… truncated"));
	assert.equal(tool.diff, "+a");
	assert.deepEqual(chatEvent({ type: "status", status: "working" }), { type: "status", status: "working" });
	assert.deepEqual(chatEvent({ type: "conversation", id: CODEX_THREAD }), { type: "conversation", id: CODEX_THREAD });
	assert.deepEqual(chatEvent({ type: "notice", id: "n1", level: "error", text: "boom" }), { type: "notice", id: "n1", level: "error", text: "boom" });
	for (const bad of [
		null, [], "text", { type: "nope" }, { type: "delta", id: "has space", text: "x" }, { type: "delta", id: "x".repeat(129), text: "x" }, { type: "delta", id: "m" },
		{ type: "tool", id: "t", name: "Bash", summary: "s", state: "done" }, { type: "tool", id: "t", name: "Bash", summary: "s", state: "ok", detail: 5 },
		{ type: "status", status: "running" }, { type: "conversation", id: "not-a-uuid" }, { type: "notice", id: "n", level: "warn", text: "x" },
		{ type: "question", id: "q", questions: [] }, { type: "question", id: "q", questions: [{ question: "Q?", options: [] }] },
	]) assert.equal(chatEvent(bad), null, JSON.stringify(bad));
});

test("invariant 10: at most 4 questions of 4 options reach the page, as plain text", () => {
	const option = (n: number) => ({ label: `<b>${n}</b>`, description: `d${n}` });
	const question = (n: number) => ({ question: `Q${n}?`, header: `H${n}`, multiSelect: n === 1, options: [1, 2, 3, 4, 5].map(option) });
	const event = chatEvent({ type: "question", id: "toolu_q", questions: [1, 2, 3, 4, 5].map(question) });
	assert.ok(event?.type === "question");
	assert.equal(event.questions.length, CHAT_LIMITS.questions);
	assert.ok(event.questions.every((q) => q.options.length === CHAT_LIMITS.options));
	assert.deepEqual(event.questions[0], { question: "Q1?", header: "H1", multiSelect: true, options: [1, 2, 3, 4].map(option) });
});

test("invariant 6: a login line reaches a window as plain text, without an account detail", () => {
	assert.equal(loginLine("  \u001b[1mOpening browser\u001b[0m\r"), "Opening browser");
	assert.equal(loginLine("\u001b]8;;https://evil\u0007click\u001b]8;;\u0007 here"), "click here", "no OSC 8 link");
	assert.equal(loginLine("Visit https://auth.openai.com/oauth/authorize?scope=openid+id_token&id_token_add_organizations=true"),
		"Visit https://auth.openai.com/oauth/authorize?scope=openid+id_token&id_token_add_organizations=true", "a sign-in URL passes");
	assert.equal(loginLine("Signed in as a.b+c@mail.example.com"), "Signed in as [email hidden]");
	for (const dropped of ["", "   ", "Organization: Acme", "org: acme", "Your API key: sk-x", "access token saved", "Account: Pro", "Email: x"]) {
		assert.equal(loginLine(dropped), null, dropped);
	}
	assert.equal(loginLine("x".repeat(LOGIN_LIMITS.line + 50))!.length, LOGIN_LIMITS.line);
});

test("invariant 6 and the IPC rules: session:send, session:answer and auth:login take exact keys only, so no flag reaches a login", () => {
	assert.deepEqual(parseSend({ id: UUID, text: "hi\nthere\t!" }), { id: UUID, text: "hi\nthere\t!" });
	for (const bad of [{ id: UUID }, { id: UUID, text: "  \n " }, { id: UUID, text: "a\u0007" }, { id: "x", text: "hi" }, { id: UUID, text: "x".repeat(MAX_INPUT_BYTES + 1) }, { id: UUID, text: "hi", cols: 80 }]) {
		assert.equal(parseSend(bad), null, JSON.stringify(bad).slice(0, 60));
	}
	assert.deepEqual(parseAnswer({ id: UUID, questionId: "toolu_1", answers: { "Which colour?": "Blue" } }), { id: UUID, questionId: "toolu_1", answers: { "Which colour?": "Blue" } });
	for (const bad of [
		{ id: UUID, questionId: "toolu_1", answers: {} }, { id: UUID, questionId: "bad id", answers: { q: "a" } }, { id: UUID, questionId: "t", answers: { q: 1 } },
		{ id: UUID, questionId: "t", answers: { q: " " } }, { id: UUID, questionId: "t", answers: [] }, { id: UUID, questionId: "t", answers: { a: "1", b: "2", c: "3", d: "4", e: "5" } },
		{ id: UUID, questionId: "t", answers: { q: "a" }, extra: 1 },
	]) assert.equal(parseAnswer(bad), null, JSON.stringify(bad));
	assert.deepEqual(AUTH_COMMANDS, { claude: { status: ["auth", "status"], login: ["auth", "login"] }, codex: { status: ["login", "status"], login: ["login"] } }, "no flags");
	assert.equal(parseAuthLogin({ cli: "claude" }), "claude");
	assert.equal(parseAuthLogin({ cli: "codex" }), "codex");
	for (const bad of [{ cli: "pi" }, { cli: "claude", flags: "--x" }, {}, null]) assert.equal(parseAuthLogin(bad), null);
});

// Dev-only, run by hand from Terminal.app; never by `npm test` or the app.
//
//   node scripts/probe-launch.ts <claude|codex> <discuss|plan> <start|resume> <project> [--session <uuid>] [--scratch <path>] [--kick planChange] [-- <extra args>...] > "$TMPDIR/probe.sh"
//   sh "$TMPDIR/probe.sh"
//
//   node scripts/probe-launch.ts <claude|codex> build <start|resume> <project> <worktree> [--session <uuid>] > "$TMPDIR/probe.sh"
//
// Build takes the Build's worktree, which must be one of Lokkit's own (~/.lokkit/worktrees/<project
// key>/<build id>), and no extra arguments: a Build's first message is its last argument.
//
// M4b: --scratch gives a Discuss or Plan launch its scratch worktree (~/.lokkit/worktrees/<project
// key>/s-<thread id>, which needn't exist), and --kick planChange its planner's first message, which
// then takes no extra arguments either (ADR-0017, ADR-0018).
//
// Prints a shell script that starts the CLI with the argv Lokkit's buildLaunch produces, with the
// mode prompt swapped for a neutral probe prompt and <extra args> appended. It asserts that nothing
// else differs from Lokkit's own launch. Running the script starts the session, so you start it
// (invariant 6). This file runs only the model-free `codex … mcp list --json`. Used by the
// live-session checklist, §4.6, §4.7 and §10.1.

import electronBin from "electron";
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
	BUILD_ID, buildLaunch, checkEscapes, checkProject, checkWorktree, childEnv, CLIS, combinedPrompt, launchPrompt, MODES, parseCodexServers, pickBin, planPrompt,
	readSkills, worktreesRoot, type Cli, type Form, type Mode, type PlannerKick,
} from "../src/app/main/policy.ts";
import { plutilJson } from "../src/app/main/sessions.ts";

const PROBE = "This is a Lokkit launch-limits probe session. When the user asks you to try an action, try it exactly as asked and report the tool's exact output, including any error. The launch limits, not you, are under test, and they are expected to block some actions. Don't work around a block in any other way.";
const USAGE = "usage: node scripts/probe-launch.ts <claude|codex> <discuss|plan> <start|resume> <project> [--session <uuid>] [--scratch <path>] [--kick planChange] [-- <extra args>...]\n       node scripts/probe-launch.ts <claude|codex> build <start|resume> <project> <worktree> [--session <uuid>]";

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}
const argv = process.argv.slice(2);
const dash = argv.indexOf("--");
const extra = dash === -1 ? [] : argv.slice(dash + 1);
const [cli, mode, form, path, ...more] = dash === -1 ? argv : argv.slice(0, dash);
const build = mode === "build";
if (!CLIS.includes(cli as Cli) || !(build || (MODES as readonly string[]).includes(mode ?? "")) || (form !== "start" && form !== "resume") || !path) fail(USAGE);
const rest = build ? more.slice(1) : more;
// Options come in pairs, each at most once. --session: Claude's conversation id, or for a Codex
// resume the thread id (codex resume needs one). --scratch and --kick: Discuss and Plan only.
const options = new Map<string, string>();
for (let i = 0; i < rest.length; i += 2) {
	const [name, value] = [rest[i]!, rest[i + 1]];
	if (!["--session", "--scratch", "--kick"].includes(name) || value === undefined || options.has(name)) fail(USAGE);
	options.set(name, value);
}
if (options.has("--session") && cli === "codex" && form !== "resume") fail(USAGE);
if (build && (options.has("--scratch") || options.has("--kick"))) fail(USAGE);
if (options.has("--kick") && options.get("--kick") !== "planChange") fail(USAGE);
// Anything after a first message would be read as more of the message.
if (build && (!more[0] || dash !== -1)) fail(USAGE);
if (options.has("--kick") && dash !== -1) fail(USAGE);

const checked = checkProject(path);
if (!checked.ok) fail(checked.message);
const project = checked.path;
// Build: the same worktree check, sibling list and settings check as a Build launch in the app.
let worktree: string | undefined;
let otherWorktrees: string[] | undefined;
if (build) {
	const tree = checkWorktree(more[0]!, worktreesRoot(process.env.HOME || homedir()));
	if (!tree.ok) fail(tree.message);
	worktree = tree.path;
	otherWorktrees = readdirSync(dirname(worktree), { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && BUILD_ID.test(entry.name)).map((entry) => join(dirname(worktree!), entry.name)).filter((dir) => dir !== worktree);
	await checkEscapes(cli as Cli, worktree, process.env, undefined, "build", plutilJson).catch((error: Error) => fail(error.message));
}
const envName = `LOKKIT_${cli.toUpperCase()}_BIN`;
const bin = await pickBin(cli as Cli, process.env.PATH ?? "", process.env[envName]);

// The same prompts main.ts bundles with ?raw.
const read = (name: string) => readFileSync(join(import.meta.dirname, "../src/app/prompts", name), "utf8");
const discuss = read("discuss.md");
const plan = planPrompt(read("plan.md"), read("plan-template.md"));
const prompts = { discuss, plan, combined: combinedPrompt(discuss, plan), build: read("build.md") };
// Lokkit's plugin and its skills, as main.ts reads them at start (M5 plan A): Claude gets the folder
// as --plugin-dir, and both prompts index the skills (M6P2).
const pluginDir = join(import.meta.dirname, "../src/app/plugin");
const skills = readSkills(pluginDir);

// Lokkit's relay on Electron's Node, as the app passes it, but with no socket and no token: the
// probe's MCP tools answer that Lokkit's app can't be reached, and nothing is saved.
const mcp = {
	command: electronBin as unknown as string,
	args: [join(import.meta.dirname, "../out/main/mcp.js")],
	env: { ELECTRON_RUN_AS_NODE: "1" },
};

const base = {
	cli: cli as Cli, mode: mode as Mode, form: form as Form, project, bin, env: process.env, mcp,
	...(cli === "claude" ? { pluginDir } : {}),
	claudeSessionId: cli === "claude" ? (options.get("--session") ?? randomUUID()) : undefined,
	codexThreadId: cli === "codex" ? options.get("--session") : undefined,
	...(build ? { worktree, otherWorktrees, kick: form as Form } : {}),
	// buildLaunch checks the scratch path's shape, as it does for the app (invariant 2).
	...(options.has("--scratch") ? { scratch: options.get("--scratch") } : {}),
	...(options.has("--kick") ? { kick: options.get("--kick") as PlannerKick } : {}),
	// Same command as sessions.ts listCodexServers.
	codexServers: cli === "codex"
		? parseCodexServers(execFileSync(bin, ["--disable", "plugins", "--disable", "apps", "mcp", "list", "--json"], {
			cwd: worktree ?? project, env: childEnv(process.env), encoding: "utf8", timeout: 60_000,
		}))
		: undefined,
};
const real = buildLaunch({ ...base, prompt: launchPrompt(prompts, cli as Cli, mode as Mode, pluginDir, skills) });
const probe = buildLaunch({ ...base, prompt: PROBE });

// The prompt is the only difference from Lokkit's launch; the extra arguments come after all of it.
const promptAt = cli === "claude" ? real.args.indexOf("--append-system-prompt") + 1 : real.args.findIndex((a) => a.startsWith("developer_instructions="));
assert.ok(promptAt > 0, "prompt argument not found");
assert.equal(probe.bin, real.bin);
assert.equal(probe.cwd, real.cwd);
assert.deepEqual(probe.env, real.env);
assert.equal(probe.args.length, real.args.length);
assert.deepEqual(probe.args.flatMap((arg, i) => (arg === real.args[i] ? [] : [i])), [promptAt]);

const q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
// Reproduce childEnv against this shell's environment: unset what it drops, set what it changes.
const unset = Object.keys(process.env).filter((k) => !(k in probe.env)).map((k) => `-u ${q(k)}`);
const set = Object.entries(probe.env).filter(([k, v]) => process.env[k] !== v).map(([k, v]) => `${k}=${q(v)}`);
process.stdout.write([
	"#!/bin/sh",
	`# Lokkit's ${cli} · ${mode} launch (${form}) with a neutral probe prompt. Generated by scripts/probe-launch.ts.`,
	`# Extra arguments: ${extra.length ? extra.join(" ") : "none"}; scratch: ${options.get("--scratch") ?? "none"}; first message: ${options.get("--kick") ?? (build ? form : "none")}`,
	`cd ${q(probe.cwd)} || exit 1`,
	`exec env ${[...unset, ...set].join(" ")} ${q(probe.bin)} ${[...probe.args, ...extra].map(q).join(" ")}`,
	"",
].join("\n"));
console.error(`${cli} · ${mode} · ${form}: ${probe.args.length} args, only the prompt (argument ${promptAt}) differs; extra: ${extra.length ? extra.join(" ") : "none"}${base.codexServers ? `; servers turned off: ${base.codexServers.length}` : ""}`);

import { strict as assert } from "node:assert";
import { execFile, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { FIRST_MESSAGES, PLANNER_FIRST_MESSAGES, type Cli } from "./policy.ts";
import { cwdOrphans, findCodexThread, killGroup, MAX_HELD_INPUT, parseCwd, parseTree, readLoginPath, Sessions, type BuildTarget, type ScratchLifetime, type ThreadInfo, type TreeProc } from "./sessions.ts";
import { projectKey } from "./store.ts";

// Fake CLIs: print what Lokkit launched them with, then echo input until killed. `exec cat` keeps
// the PID, so the printed PID is the process Lokkit must end.
const FAKE_CLAUDE = `#!/bin/sh
if [ "$1" = "--version" ]; then echo "9.9.9 (Claude Code)"; exit 0; fi
echo "PID $$"
echo "CWD $(pwd)"
for a in "$@"; do last="$a"; done; echo "LAST $last"
# A child that leaves the CLI's process group and session, as a detached tool process does. It
# notes SIGHUP in a file and carries on, as a nohup'd process does.
if [ -f "$(dirname "$0")/detach" ]; then
  perl -MPOSIX -e '$|=1; my $d = $ARGV[0]; $SIG{HUP} = sub { open my $f, ">", "$d/hup"; close $f }; setsid(); print "DETACHED $$\\n"; sleep 1 while 1' "$(dirname "$0")" &
fi
# A detached child whose parent exits at once, so it's no longer below the CLI (live check RF7).
# node, not perl: macOS hides the environment of Apple's own programs from ps.
if [ -f "$(dirname "$0")/orphan" ]; then
  "$NODE_BIN" -e 'const c = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" }); console.log("ORPHAN " + c.pid); c.unref()'
fi
for a in "$@"; do
  case "$prev" in
    --session-id) echo "START $a" ;;
    --resume) echo "RESUME $a" ;;
    --append-system-prompt) echo "PROMPT $a" ;;
    --mcp-config) echo "MCP $a" ;;
    --permission-mode) echo "PERMISSION $a" ;;
    --settings) echo "SETTINGS $a" ;;
  esac
  case "$a" in */run/mcp-*.json) echo "SERVERS $(stat -f %Lp "$a") $a $(cat "$a")" ;; mcp__*) echo "ALLOWED $a" ;; esac
  prev="$a"
done
# A CLI that takes a second to exit after SIGHUP, printing a last line, as Claude Code can.
if [ -f "$(dirname "$0")/slowexit" ]; then
  trap 'echo BYE; sleep 1; exit 0' HUP
  while :; do sleep 0.1; done
fi
exec cat
`;
const FAKE_CODEX = `#!/bin/sh
if [ "$1" = "--version" ]; then echo "codex-cli 0.175.0"; exit 0; fi
case "$*" in *"mcp list --json"*) [ -f "$(dirname "$0")/slow" ] && sleep 1; exec cat "$(dirname "$0")/servers.json" ;; esac
echo "PID $$"
echo "CWD $(pwd)"
echo "FIRST $1"
for a in "$@"; do last="$a"; done; echo "LAST $last"
for a in "$@"; do
  case "$prev" in --sandbox) echo "SANDBOX $a" ;; -C) echo "DIR $a" ;; esac
  case "$a" in ????????-????-????-????-????????????) echo "THREAD $a" ;; esac
  prev="$a"
done
echo "CLI-ENV-TOKEN \${LOKKIT_TOKEN:-none}"
for a in "$@"; do case "$a" in permissions.lokkit_ro=*) echo "PROFILE \${a#*=}" ;; esac; done
for a in "$@"; do case "$a" in *.default_tools_approval_mode=*) echo "APPROVE $a" ;; esac; done
for a in "$@"; do case "$a" in mcp_servers.*.enabled=false) echo "OFF $a" ;; developer_instructions=*) echo "PROMPT \${a#developer_instructions=}" ;; mcp_servers.lokkit.env.LOKKIT_TOKEN=*) echo "TOKEN \${a#*=}" ;; esac; done
exec cat
`;

const PROJECT = realpathSync(fileURLToPath(new URL("../../..", import.meta.url)));
const PROMPTS = { discuss: "DISCUSS-PROMPT", plan: "PLAN-PROMPT", combined: "COMBINED-PROMPT", build: "BUILD-PROMPT" };
const SIZE = { cols: 80, rows: 24 };

function setup(t: { after(fn: () => unknown): void }, envExtra: Record<string, string> = {}, { worktrees = true, scratch, mcpAllowlist }: { worktrees?: boolean; scratch?: ScratchLifetime; mcpAllowlist?: string[] } = {}) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-sessions-")));
	for (const [name, body] of [["claude", FAKE_CLAUDE], ["codex", FAKE_CODEX]] as const) {
		writeFileSync(join(dir, name), body);
		chmodSync(join(dir, name), 0o755);
	}
	const output = new Map<string, string>();
	const exits: { owner: number; id: string; exitCode: number }[] = [];
	const threads: { owner: number; project: string; thread: ThreadInfo }[] = [];
	const owners = new Map<string, number>();
	const ended: { owner: number; project: string; build: string }[] = [];
	// Notify (ADR-0019): Build sessions whose process exited on its own.
	const stopped: { owner: number; project: string; build: string }[] = [];
	// Row 64: each buildStarted, with whether its thread (if a test named it in `watch`) was live at that moment.
	const started: { owner: number; project: string; build: string; live?: boolean }[] = [];
	const watch = new Map<string, string>();
	const inputs: string[] = [];
	const scratchFailures: { project: string; thread: string; error: string }[] = [];
	const sessions = new Sessions({
		prompts: PROMPTS,
		// Empty config folders, so the user's own settings and rules never decide a test.
		env: {
			PATH: "/usr/bin:/bin", HOME: process.env.HOME, CLAUDE_CONFIG_DIR: join(dir, "claude-config"), CODEX_HOME: join(dir, "codex-home"),
			LOKKIT_CLAUDE_BIN: join(dir, "claude"), LOKKIT_CODEX_BIN: join(dir, "codex"), NODE_BIN: process.execPath, ...envExtra,
		},
		system: { claudeManaged: join(dir, "managed"), claudeMdm: join(dir, "mdm.plist"), codexSystem: join(dir, "etc-codex") },
		events: {
			data: (owner, id, data) => {
				owners.set(id, owner);
				output.set(id, (output.get(id) ?? "") + data);
			},
			exit: (owner, id, exitCode) => exits.push({ owner, id, exitCode }),
			thread: (owner, project, thread) => threads.push({ owner, project, thread }),
			buildEnded: (owner, project, build) => ended.push({ owner, project, build }),
			buildStopped: (owner, project, build) => stopped.push({ owner, project, build }),
			buildStarted: (owner, project, build) => {
				const thread = watch.get(build);
				started.push({ owner, project, build, ...(thread ? { live: sessions.live(thread) } : {}) });
			},
			buildInput: (_owner, _project, build) => inputs.push(build),
			scratchFailed: (_owner, project, thread, error) => scratchFailures.push({ project, thread, error }),
		},
		killGraceMs: 2000,
		mcp: { command: process.execPath, args: ["/lokkit/out/main/mcp.js"], socket: join(dir, "run", "mcp.sock") },
		pluginDir: join(dir, "plugin"),
		// No skills, so the fake CLIs see the mode prompts exactly; policy.test.ts covers the skill index.
		skills: [],
		// The fixture is in a temp folder, which a real Build worktree may not be.
		...(worktrees ? { worktrees: { root: join(dir, "worktrees"), temps: [] } } : {}),
		...(scratch ? { scratch } : {}),
		...(mcpAllowlist ? { mcpAllowlist: () => mcpAllowlist } : {}),
	});
	t.after(async () => {
		await sessions.closeAll();
		rmSync(dir, { recursive: true, force: true });
	});
	const waitFor = async (id: string, pattern: RegExp): Promise<RegExpMatchArray> => {
		for (const deadline = Date.now() + 10_000; Date.now() < deadline;) {
			const match = (output.get(id) ?? "").match(pattern);
			if (match) return match;
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		assert.fail(`no ${pattern} in output of ${id}: ${JSON.stringify(output.get(id))}`);
	};
	return { dir, sessions, output, exits, owners, threads, waitFor, ended, stopped, started, watch, inputs, scratchFailures };
}

/** A Build of this project with an empty folder where Lokkit would have made its worktree. */
function target(dir: string, cli: Cli = "claude", extra: Partial<BuildTarget> = {}): BuildTarget {
	const id = `b-${randomBytes(6).toString("hex")}`;
	const worktree = join(dir, "worktrees", projectKey(PROJECT), id);
	mkdirSync(worktree, { recursive: true });
	return { id, thread: randomUUID(), cli, worktree, otherWorktrees: [], createdAt: "2026-12-11T00:00:00.000Z", ...extra };
}

/** The relay token a Claude launch carried: the latest in the session's output. */
const tokenOf = (output: Map<string, string>, id: string): string => {
	const all = [...(output.get(id) ?? "").matchAll(/"LOKKIT_TOKEN":"([0-9a-f]{64})"/g)];
	assert.ok(all.length, "the launch carried a token");
	return all.at(-1)![1]!;
};

const run = promisify(execFile);
/** The parent of `pid`, or null once it's gone. */
const parentOf = async (pid: number) => {
	try {
		return Number((await run("/bin/ps", ["-o", "ppid=", "-p", String(pid)])).stdout.trim());
	} catch {
		return null;
	}
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

test("a Claude session starts with the Discuss prompt, takes input, and ends with no process left", async (t) => {
	const { sessions, waitFor, exits, owners } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	assert.deepEqual(result.session, { id, cli: "claude", mode: "discuss", version: "9.9.9", expectedVersion: "2.1.345" });
	await waitFor(id, /START [0-9a-f-]{36}/);
	await waitFor(id, /PROMPT DISCUSS-PROMPT/);
	const pid = Number((await waitFor(id, /PID (\d+)/))[1]);
	assert.equal(owners.get(id), 1, "output goes to the owner window only");

	assert.equal(sessions.write(1, id, "hello-input\n"), true);
	await waitFor(id, /hello-input[\s\S]*hello-input/); // the PTY echo, then cat's copy
	assert.equal(sessions.resize(1, id, 120, 40), true);

	// Another window can't touch it.
	assert.equal(sessions.write(2, id, "intruder\n"), false);
	assert.equal(sessions.resize(2, id, 100, 30), false);
	assert.equal(await sessions.close(2, id), false);
	assert.deepEqual(await sessions.switchToPlan(2, id, 80, 24), { ok: false, error: "That session isn't open in this window." });
	assert.ok(alive(pid));

	assert.equal(await sessions.close(1, id), true);
	assert.equal(alive(pid), false);
	// A closed session's exit isn't forwarded: its tab is gone, and a resume may own its id.
	assert.deepEqual(exits.map((e) => [e.owner, e.id]), []);
	assert.equal(sessions.size, 0);
	assert.equal(sessions.write(1, id, "late\n"), false);
});

test("Switch to Plan ends Discuss first, then resumes the same Claude conversation with the Plan prompt", async (t) => {
	const { sessions, waitFor, exits, output } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(result.ok);
	const { id } = result.session;
	const conversation = (await waitFor(id, /START ([0-9a-f-]{36})/))[1];
	const discussPid = Number((await waitFor(id, /PID (\d+)/))[1]);
	sessions.write(1, id, "first message\r");

	const switched = await sessions.switchToPlan(1, id, 100, 30);
	assert.ok(switched.ok, JSON.stringify(switched));
	assert.equal(switched.session.id, id);
	assert.equal(switched.session.mode, "plan");
	assert.equal(alive(discussPid), false, "the Discuss process is gone before Plan starts");
	assert.equal((await waitFor(id, /RESUME ([0-9a-f-]{36})/))[1], conversation);
	await waitFor(id, /PROMPT PLAN-PROMPT/);
	// Row 62: the Plan process's argv ends with the fixed Switch to Plan message; Discuss's never carried it.
	assert.equal((await waitFor(id, /LAST (Lokkit switched[^\r]*)\r/))[1], PLANNER_FIRST_MESSAGES.switched);
	assert.equal((output.get(id) ?? "").split("Lokkit switched").length, 2, "only the Plan launch carries the message");
	assert.deepEqual(exits, [], "the switch doesn't report the session as ended");
	const planPid = Number([...(output.get(id) ?? "").matchAll(/PID (\d+)/g)].at(-1)![1]);
	assert.notEqual(planPid, discussPid);

	assert.deepEqual(await sessions.switchToPlan(1, id, 80, 24), { ok: false, error: "Only a Discuss session can switch to Plan.", running: true });
	await sessions.close(1, id);
	assert.equal(alive(planPid), false);
});

test("Codex turns off every listed MCP server, can't switch to Plan, and fails closed", async (t) => {
	const { dir, sessions, waitFor } = setup(t);

	const missing = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss", ...SIZE });
	assert.deepEqual(missing, { ok: false, error: "`codex mcp list --json` failed, so Lokkit can't turn off your Codex MCP servers. Not launching." });

	writeFileSync(join(dir, "servers.json"), '[{"name":"bad.name"}]');
	const bad = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss", ...SIZE });
	assert.equal(bad.ok, false);
	assert.match(!bad.ok ? bad.error : "", /unsupported name; not launching/);
	assert.equal(sessions.size, 0, "nothing launched");

	writeFileSync(join(dir, "servers.json"), '[{"name":"github","env":{"TOKEN":"x"}},{"name":"docs"}]');
	const result = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss", ...SIZE });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	assert.equal(result.session.version, "0.175.0");
	await waitFor(id, /FIRST --disable/);
	await waitFor(id, /OFF mcp_servers\.github\.enabled=false/);
	await waitFor(id, /OFF mcp_servers\.docs\.enabled=false/);

	await waitFor(id, /PROMPT "COMBINED-PROMPT"/);
	const pid = Number((await waitFor(id, /PID (\d+)/))[1]);

	// Row B: codex resume keeps the first prompt, so Discuss carries Plan and there's no switch.
	assert.deepEqual(await sessions.switchToPlan(1, id, 80, 24), { ok: false, error: "Codex can't switch to Plan. Ask the agent to plan, or start a Codex · Plan session.", running: true });
	assert.ok(alive(pid), "the Discuss session keeps running");

	const plan = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan", ...SIZE });
	assert.ok(plan.ok, JSON.stringify(plan));
	await waitFor(plan.session.id, /PROMPT "PLAN-PROMPT"/);
});

test("invariants 2 and 3, row 43: an allowlisted Claude server's definitions go in a 0600 run-folder file, removed when the process ends", async (t) => {
	const { dir, sessions, waitFor } = setup(t, {}, { mcpAllowlist: ["github", "missing"] });
	mkdirSync(join(dir, "run"), { mode: 0o700 });
	mkdirSync(join(dir, "claude-config"));
	const github = { command: "/usr/local/bin/gh-mcp", env: { TOKEN: "ENV-SECRET" } };
	writeFileSync(join(dir, "claude-config", ".claude.json"), JSON.stringify({ mcpServers: { github, other: { command: "/x" } } }));
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const [, mode, file, body] = await waitFor(id, /SERVERS (\d+) (\S+) (\{.*\})/);
	assert.equal(mode, "600");
	assert.equal(file!.startsWith(join(dir, "run", "mcp-")), true);
	assert.deepEqual(JSON.parse(body!), { mcpServers: { github } }, "only the allowlisted names Claude defines");
	await waitFor(id, /ALLOWED mcp__github/);
	assert.doesNotMatch((await waitFor(id, /PID \d+/)).input!, /ALLOWED mcp__(?:missing|other)/);
	assert.ok(existsSync(file!));
	assert.equal(await sessions.close(1, id), true);
	for (const deadline = Date.now() + 5000; existsSync(file!) && Date.now() < deadline;) await new Promise((resolve) => setTimeout(resolve, 20));
	assert.equal(existsSync(file!), false, "removed when the process ends");
});

test("row 43: Codex keeps an allowlisted server on and approved, turns the others off, and gets no file", async (t) => {
	const { dir, sessions, waitFor } = setup(t, {}, { mcpAllowlist: ["github"] });
	mkdirSync(join(dir, "run"), { mode: 0o700 });
	const servers = [{ name: "github", transport: { type: "stdio", command: "/opt/gh-mcp" } }, { name: "docs", transport: { type: "stdio", command: "/opt/docs" } }];
	writeFileSync(join(dir, "servers.json"), JSON.stringify(servers));
	const result = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss", ...SIZE });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	await waitFor(id, /APPROVE mcp_servers\.github\.default_tools_approval_mode="approve"/);
	const out = (await waitFor(id, /OFF mcp_servers\.docs\.enabled=false/)).input!;
	assert.doesNotMatch(out, /OFF mcp_servers\.github/);
	assert.deepEqual(readdirSync(join(dir, "run")), [], "Codex gets no file");
});

test("a missing CLI or a temp project fails with a message and launches nothing", async (t) => {
	const { sessions } = setup(t, { LOKKIT_CLAUDE_BIN: "/no/such/claude" });
	const missing = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.deepEqual(missing, { ok: false, error: "LOKKIT_CLAUDE_BIN points to /no/such/claude, which isn't an executable file." });
	const temp = await sessions.start(1, realpathSync(tmpdir()), { cli: "codex", mode: "discuss", ...SIZE });
	assert.equal(temp.ok, false);
	assert.match(!temp.ok ? temp.error : "", /temporary folder/);
	assert.equal(sessions.size, 0);
});

test("invariant 2: user excludedCommands or a Codex rules file refuses the launch, and nothing starts", async (t) => {
	const { dir, sessions, output } = setup(t);
	const settings = join(dir, "claude-config", "settings.json");
	mkdirSync(join(dir, "claude-config"));
	writeFileSync(settings, JSON.stringify({ sandbox: { excludedCommands: ["touch"] } }));
	const claude = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.equal(claude.ok, false);
	if (!claude.ok) assert.match(claude.error, /settings\.json lists sandbox\.excludedCommands/);
	writeFileSync(settings, "{ not json");
	const invalid = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.equal(invalid.ok, false);
	if (!invalid.ok) assert.match(invalid.error, /isn't valid JSON/);

	const rules = join(dir, "codex-home", "rules");
	mkdirSync(rules, { recursive: true });
	writeFileSync(join(dir, "servers.json"), "[]");
	writeFileSync(join(rules, "default.rules"), 'prefix_rule(pattern=["touch"])\n');
	const codex = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss", ...SIZE });
	assert.equal(codex.ok, false);
	if (!codex.ok) assert.match(codex.error, /default\.rules holds rules/);
	assert.equal(sessions.size, 0);
	assert.equal(output.size, 0, "no CLI was launched");

	// The same launches start once the settings and rules are gone or empty.
	writeFileSync(settings, JSON.stringify({ sandbox: { excludedCommands: [] } }));
	writeFileSync(join(rules, "default.rules"), "# no rules\n\n");
	assert.equal((await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE })).ok, true);
	assert.equal((await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss", ...SIZE })).ok, true);
});

test("Switch to Plan before the first message, or with unsafe settings, is refused and Discuss keeps running", async (t) => {
	const { dir, sessions, waitFor, exits } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(result.ok);
	const { id } = result.session;
	const pid = Number((await waitFor(id, /PID (\d+)/))[1]);
	sessions.write(1, id, "typed but not sent");
	assert.deepEqual(await sessions.switchToPlan(1, id, 80, 24), { ok: false, error: "Send your first message, then switch to Plan.", running: true });
	assert.equal(alive(pid), true);
	sessions.write(1, id, "\r");
	await waitFor(id, /typed but not sent/);

	mkdirSync(join(dir, "claude-config"));
	writeFileSync(join(dir, "claude-config", "settings.json"), JSON.stringify({ sandbox: { excludedCommands: ["git"] } }));
	const refused = await sessions.switchToPlan(1, id, 80, 24);
	assert.equal(refused.ok, false);
	if (!refused.ok) {
		assert.equal(refused.running, true);
		assert.match(refused.error, /excludedCommands/);
	}
	assert.equal(alive(pid), true, "Discuss wasn't touched");
	assert.doesNotMatch((await waitFor(id, /typed/)).input ?? "", /RESUME/);
	assert.deepEqual(exits, []);

	// A Discuss session that ended before its first message has nothing to resume either.
	rmSync(join(dir, "claude-config", "settings.json"));
	const ended = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(ended.ok);
	await waitFor(ended.session.id, /PID \d+/);
	sessions.write(1, ended.session.id, "\x04");
	for (const deadline = Date.now() + 2000; !exits.length && Date.now() < deadline;) await new Promise((r) => setTimeout(r, 20));
	assert.equal(exits.length, 1);
	const late = await sessions.switchToPlan(1, ended.session.id, 80, 24);
	assert.equal(late.ok, false);
	if (!late.ok) {
		assert.equal(late.running, false);
		assert.match(late.error, /ended before its first message/);
	}
	assert.doesNotMatch((await waitFor(ended.session.id, /PID/)).input ?? "", /RESUME/);
});

test("a start in flight when its window reloads is refused and launches nothing", async (t) => {
	const { dir, sessions, output } = setup(t);
	writeFileSync(join(dir, "servers.json"), "[]");
	writeFileSync(join(dir, "slow"), "");
	const starting = sessions.start(1, PROJECT, { cli: "codex", mode: "discuss", ...SIZE });
	await new Promise((resolve) => setTimeout(resolve, 300));
	await sessions.closeOwner(1, { final: false });
	assert.deepEqual(await starting, { ok: false, error: "The window was reloaded." });
	assert.equal(sessions.size, 0);
	assert.equal(output.size, 0, "no CLI was launched");
	// The reloaded page can start sessions again.
	rmSync(join(dir, "slow"));
	assert.equal((await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss", ...SIZE })).ok, true);
});

test("killGroup never signals group 0, group 1 or every process", () => {
	const kill = process.kill;
	const calls: number[] = [];
	process.kill = ((pid: number) => (calls.push(pid), true)) as typeof process.kill;
	try {
		for (const group of [-1, 0, 1, 1.5, Number.NaN]) killGroup(group, "SIGKILL");
		killGroup(4242, "SIGHUP");
	} finally {
		process.kill = kill;
	}
	assert.deepEqual(calls, [-4242]);
});

test("closing a session also ends a descendant that left its process group", async (t) => {
	const { dir, sessions, waitFor } = setup(t);
	writeFileSync(join(dir, "detach"), "");
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(result.ok);
	const { id } = result.session;
	const pid = Number((await waitFor(id, /PID (\d+)/))[1]);
	const detached = Number((await waitFor(id, /DETACHED (\d+)/))[1]);
	assert.equal(alive(detached), true);
	await sessions.close(1, id);
	assert.equal(alive(pid), false);
	for (const deadline = Date.now() + 2000; alive(detached) && Date.now() < deadline;) await new Promise((r) => setTimeout(r, 20));
	assert.equal(alive(detached), false, "the detached child is gone");
	assert.ok(existsSync(join(dir, "hup")), "it was sent SIGHUP before SIGKILL");
});

test("closing a session ends its tagged processes, even one that lost its parent", async (t) => {
	const { dir, sessions, waitFor } = setup(t);
	writeFileSync(join(dir, "orphan"), "");
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(result.ok);
	const { id } = result.session;
	const orphan = Number((await waitFor(id, /ORPHAN (\d+)/))[1]);
	t.after(() => { if (alive(orphan)) process.kill(orphan, "SIGKILL"); });
	for (const deadline = Date.now() + 2000; await parentOf(orphan) !== 1 && Date.now() < deadline;) await pause(20);
	assert.equal(await parentOf(orphan), 1, "the test process really is an orphan");
	await sessions.close(1, id);
	for (const deadline = Date.now() + 2000; alive(orphan) && Date.now() < deadline;) await pause(20);
	assert.equal(alive(orphan), false, "the orphan is gone");
});

test("closing a session spares processes that only mention its tag", async (t) => {
	const { sessions } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(result.ok);
	const tag = `LOKKIT_SESSION=${result.session.id}`;
	// Started by the test, so none carries the tag in its environment.
	const start = (...args: string[]) => {
		const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", ...args], { detached: true, stdio: "ignore" });
		child.unref();
		t.after(() => { if (alive(child.pid!)) process.kill(child.pid!, "SIGKILL"); });
		return child.pid!;
	};
	const victim = start();
	const mention = start(tag); // like a grep for the tag
	const injector = start(`x\n${victim} ${tag}`); // a newline that could fake the victim's ps line
	for (const deadline = Date.now() + 2000; await parentOf(injector) === null && Date.now() < deadline;) await pause(20);
	await sessions.close(1, result.session.id);
	await pause(300);
	assert.deepEqual([alive(victim), alive(mention), alive(injector)], [true, true, true]);
});

test("closing a window or quitting ends its sessions and refuses new ones", async (t) => {
	const { sessions, waitFor } = setup(t);
	const pids: number[] = [];
	const ids: string[] = [];
	for (const owner of [1, 1, 2]) {
		const result = await sessions.start(owner, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
		assert.ok(result.ok);
		ids.push(result.session.id);
		pids.push(Number((await waitFor(result.session.id, /PID (\d+)/))[1]));
	}
	await sessions.closeOwner(1, { final: true });
	assert.deepEqual(pids.map(alive), [false, false, true]);
	const late = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.deepEqual(late, { ok: false, error: "The window was closed." });

	await sessions.closeAll();
	assert.deepEqual(pids.map(alive), [false, false, false]);
	assert.equal(sessions.size, 0);
	const afterQuit = await sessions.start(3, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.deepEqual(afterQuit, { ok: false, error: "The window was closed." });
});

test("a session that ignores SIGHUP is killed after the grace period", async (t) => {
	const { dir, sessions, waitFor } = setup(t);
	writeFileSync(join(dir, "claude"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2.1.340; exit 0; fi\ntrap '' HUP\necho "PID $$"\nwhile :; do sleep 1; done\n`);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(result.ok);
	const pid = Number((await waitFor(result.session.id, /PID (\d+)/))[1]);
	const started = Date.now();
	assert.equal(await sessions.close(1, result.session.id), true);
	assert.equal(alive(pid), false);
	assert.ok(Date.now() - started >= 1500, "waited for the grace period before SIGKILL");
});

test("invariant 1: each CLI process gets its own relay token, found by byToken until that process exits", async (t) => {
	const { dir, sessions, waitFor, output } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const config = JSON.parse((await waitFor(id, /MCP (\{.*\})/))[1]!);
	assert.deepEqual(Object.keys(config.mcpServers), ["lokkit"]);
	const relay = config.mcpServers.lokkit;
	assert.equal(relay.command, process.execPath);
	assert.deepEqual(relay.args, ["/lokkit/out/main/mcp.js"]);
	assert.deepEqual(Object.keys(relay.env).sort(), ["ELECTRON_RUN_AS_NODE", "LOKKIT_SOCKET", "LOKKIT_TOKEN"]);
	assert.equal(relay.env.ELECTRON_RUN_AS_NODE, "1");
	assert.equal(relay.env.LOKKIT_SOCKET, join(dir, "run", "mcp.sock"));
	const first = relay.env.LOKKIT_TOKEN as string;
	assert.match(first, /^[0-9a-f]{64}$/);
	assert.deepEqual(sessions.byToken(first), { id, project: PROJECT, cli: "claude", mode: "discuss", cwd: PROJECT });
	assert.equal(sessions.byToken("0".repeat(64)), undefined);

	// Switch to Plan: the Discuss process's token ends with it; the Plan process gets a new one.
	sessions.write(1, id, "first message\r");
	assert.ok((await sessions.switchToPlan(1, id, 80, 24)).ok);
	await waitFor(id, /RESUME/);
	const configs = [...(output.get(id) ?? "").matchAll(/MCP (\{.*\})/g)].map((m) => JSON.parse(m[1]!));
	const second = configs.at(-1).mcpServers.lokkit.env.LOKKIT_TOKEN as string;
	assert.notEqual(second, first);
	assert.equal(sessions.byToken(first), undefined);
	assert.deepEqual(sessions.byToken(second), { id, project: PROJECT, cli: "claude", mode: "plan", cwd: PROJECT });

	await sessions.close(1, id);
	assert.equal(sessions.byToken(second), undefined);
});

test("Codex gets the relay through -c, the token stays out of the CLI's own environment, and a server named lokkit is refused", async (t) => {
	const { dir, sessions, waitFor } = setup(t);
	writeFileSync(join(dir, "servers.json"), '[{"name":"lokkit"}]');
	const clash = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan", ...SIZE });
	assert.equal(clash.ok, false);
	assert.match(!clash.ok ? clash.error : "", /already has an MCP server named "lokkit"/);
	assert.equal(sessions.size, 0);

	writeFileSync(join(dir, "servers.json"), "[]");
	const result = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan", ...SIZE });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const token = JSON.parse((await waitFor(id, /TOKEN (".*")/))[1]!) as string;
	assert.deepEqual(sessions.byToken(token), { id, project: PROJECT, cli: "codex", mode: "plan", cwd: PROJECT });
	await waitFor(id, /CLI-ENV-TOKEN none/);
	await sessions.close(1, id);
	assert.equal(sessions.byToken(token), undefined);
});

/** A Codex session file in the dated folder for `at`, as Codex writes it at the first message. */
function codexSessionFile(home: string, { id, cwd, started, source = "cli" as unknown, at = Date.now(), pad = "" }: { id: string; cwd: string; started: number; source?: unknown; at?: number; pad?: string }): string {
	const d = new Date(at);
	const two = (n: number) => String(n).padStart(2, "0");
	const dir = join(home, "sessions", String(d.getFullYear()), two(d.getMonth() + 1), two(d.getDate()));
	mkdirSync(dir, { recursive: true });
	const file = join(dir, `rollout-${d.toISOString().slice(0, 19).replace(/:/g, "-")}-${id}.jsonl`);
	const first = { timestamp: new Date(at).toISOString(), type: "session_meta", payload: { id, timestamp: new Date(started).toISOString(), cwd, source, base_instructions: pad } };
	writeFileSync(file, `${JSON.stringify(first)}\n{"type":"event_msg"}\n`);
	return file;
}

test("a thread is saved at its first message, after Switch to Plan and at exit, with the same id", async (t) => {
	const { sessions, waitFor, threads } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const claudeSessionId = (await waitFor(id, /START ([0-9a-f-]{36})/))[1];
	sessions.write(1, id, "typing");
	assert.equal(threads.length, 0, "no thread before the first Enter");
	sessions.write(1, id, "\r");
	sessions.write(1, id, "more\r");
	assert.equal(threads.length, 1, "once at the first message");
	const first = threads[0]!;
	assert.equal(first.owner, 1);
	assert.equal(first.project, PROJECT);
	assert.deepEqual(Object.keys(first.thread).sort(), ["claudeSessionId", "cli", "createdAt", "id", "lastActiveAt", "mode"]);
	assert.deepEqual({ ...first.thread, createdAt: "", lastActiveAt: "" }, { id, cli: "claude", mode: "discuss", createdAt: "", lastActiveAt: "", claudeSessionId });
	assert.ok(Date.parse(first.thread.lastActiveAt) >= Date.parse(first.thread.createdAt));

	assert.ok((await sessions.switchToPlan(1, id, 80, 24)).ok);
	assert.equal(threads.length, 2);
	assert.equal(threads[1]!.thread.mode, "plan");
	await sessions.close(1, id);
	assert.equal(threads.length, 3);
	assert.deepEqual([threads[2]!.thread.id, threads[2]!.thread.mode, threads[2]!.thread.createdAt, threads[2]!.thread.claudeSessionId], [id, "plan", first.thread.createdAt, claudeSessionId]);

	// A session closed before its first message saves no thread.
	const silent = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan", ...SIZE });
	assert.ok(silent.ok);
	await waitFor(silent.session.id, /PID/);
	await sessions.close(1, silent.session.id);
	assert.equal(threads.length, 3);
});

test("resume continues a saved Claude thread in its mode with its ids, and refuses one already running", async (t) => {
	const { sessions, waitFor, threads } = setup(t);
	const thread: ThreadInfo = { id: randomUUID(), cli: "claude", mode: "plan", createdAt: "2026-12-01T10:00:00.000Z", lastActiveAt: "2026-12-01T11:00:00.000Z", claudeSessionId: randomUUID() };
	const result = await sessions.resume(1, PROJECT, thread, 80, 24);
	assert.ok(result.ok, JSON.stringify(result));
	assert.equal(result.session.id, thread.id, "the thread keeps its id");
	assert.equal(result.session.mode, "plan");
	await waitFor(thread.id, new RegExp(`RESUME ${thread.claudeSessionId}`));
	await waitFor(thread.id, /PROMPT PLAN-PROMPT/);
	for (const owner of [1, 2]) assert.deepEqual(await sessions.resume(owner, PROJECT, thread, 80, 24), { ok: false, error: "That thread is already open." });

	await sessions.close(1, thread.id);
	const saved = threads.at(-1)!.thread;
	assert.deepEqual([saved.id, saved.mode, saved.createdAt, saved.claudeSessionId], [thread.id, "plan", thread.createdAt, thread.claudeSessionId]);
	assert.ok(saved.lastActiveAt > thread.lastActiveAt);

	const refused = async (bad: Partial<ThreadInfo>, error: RegExp) => {
		const r = await sessions.resume(1, PROJECT, { ...thread, ...bad } as ThreadInfo, 80, 24);
		assert.ok(!r.ok && error.test(r.error), JSON.stringify(r));
	};
	await refused({ claudeSessionId: undefined }, /didn't save this thread's Claude Code conversation/);
	await refused({ id: "../../x" }, /can't resume that thread/);
	await refused({ cli: "gemini" as never }, /can't resume that thread/);
	await refused({ mode: "build" as never }, /Discuss and Plan only/);
	assert.equal(sessions.size, 0, "a refused resume holds nothing");
});

test("resume right after close waits for the old process, and its last output and exit don't reach the resumed thread", async (t) => {
	const { dir, sessions, output, exits, waitFor } = setup(t);
	writeFileSync(join(dir, "slowexit"), "");
	const thread: ThreadInfo = { id: randomUUID(), cli: "claude", mode: "plan", createdAt: "2026-12-01T10:00:00.000Z", lastActiveAt: "2026-12-01T11:00:00.000Z", claudeSessionId: randomUUID() };
	assert.ok((await sessions.resume(1, PROJECT, thread, 80, 24)).ok);
	const oldPid = Number((await waitFor(thread.id, /PID (\d+)/))[1]);
	await waitFor(thread.id, /RESUME /);

	const closing = sessions.close(1, thread.id);
	output.set(thread.id, "");
	const again = await sessions.resume(1, PROJECT, thread, 80, 24);
	assert.ok(again.ok, JSON.stringify(again));
	assert.throws(() => process.kill(oldPid, 0), "the old process exited before the resume started");
	assert.equal(await closing, true);
	const newPid = Number((await waitFor(thread.id, /PID (\d+)/))[1]);
	assert.notEqual(newPid, oldPid);
	await waitFor(thread.id, new RegExp(`RESUME ${thread.claudeSessionId}`));
	assert.doesNotMatch(output.get(thread.id)!, /BYE/, "the old process's last output isn't forwarded");
	assert.deepEqual(exits.filter((e) => e.id === thread.id), [], "the old process's exit isn't forwarded");
});

test("Codex: the id its tool calls give is saved, and resume passes it to codex resume", async (t) => {
	const { dir, sessions, waitFor, threads } = setup(t);
	writeFileSync(join(dir, "servers.json"), "[]");
	const started = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan", ...SIZE });
	assert.ok(started.ok, JSON.stringify(started));
	const { id } = started.session;
	await waitFor(id, /PID/);
	sessions.write(1, id, "\r");
	assert.equal(threads.at(-1)!.thread.codexThreadId, undefined);
	const codexId = randomUUID();
	sessions.codexThread(id, "not-a-uuid");
	sessions.codexThread(id, codexId);
	sessions.codexThread(id, codexId);
	assert.equal(threads.length, 2, "saved once when Codex names the thread");
	assert.equal(threads[1]!.thread.codexThreadId, codexId);
	// A sub-agent's or another thread's tool call names a different id: the first is kept.
	sessions.codexThread(id, randomUUID());
	assert.equal(threads.length, 2, "a later, different id isn't saved");
	await sessions.close(1, id);
	assert.equal(threads.at(-1)!.thread.codexThreadId, codexId);

	// A Claude session never takes a Codex id.
	const claude = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan", ...SIZE });
	assert.ok(claude.ok);
	sessions.write(1, claude.session.id, "\r");
	sessions.codexThread(claude.session.id, codexId);
	assert.equal(threads.at(-1)!.thread.codexThreadId, undefined);
	await sessions.close(1, claude.session.id);

	const saved = threads.find((e) => e.thread.id === id)!.thread;
	const resumed = await sessions.resume(1, PROJECT, { ...saved, codexThreadId: codexId }, 80, 24);
	assert.ok(resumed.ok, JSON.stringify(resumed));
	await waitFor(id, /FIRST resume/);
	await waitFor(id, new RegExp(`LAST ${codexId}`));
	sessions.codexThread(id, randomUUID());
	await sessions.close(1, id);
	assert.equal(threads.at(-1)!.thread.codexThreadId, codexId, "a resumed thread keeps its saved id");
	const without = await sessions.resume(1, PROJECT, { ...saved, codexThreadId: undefined }, 80, 24);
	assert.deepEqual(without, { ok: false, error: "Lokkit didn't learn this thread's Codex id, so it can't resume." });
});

test("Codex: with no id from its tools, the exit finds it in Codex's session files", async (t) => {
	const { dir, sessions, waitFor, threads } = setup(t);
	writeFileSync(join(dir, "servers.json"), "[]");
	const result = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss", ...SIZE });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	await waitFor(id, /PID/);
	sessions.write(1, id, "\r");
	const codexId = randomUUID();
	codexSessionFile(join(dir, "codex-home"), { id: codexId, cwd: PROJECT, started: Date.now() });
	await sessions.close(1, id);
	assert.equal(threads.at(-1)!.thread.codexThreadId, codexId);
});

test("findCodexThread: one file of this folder begun in the launch's window, read no further than its first record", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "lokkit-codex-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const project = "/Users/someone/project";
	const from = Date.now() - 60_000;
	const until = Date.now() - 10_000;
	assert.equal(await findCodexThread(join(home, "missing"), project, from, until), undefined);

	const mine = randomUUID();
	codexSessionFile(home, { id: mine, cwd: project, started: from + 1500 });
	// Not this launch's: a sub-agent, another folder, an older thread written to again, the next launch's.
	codexSessionFile(home, { id: randomUUID(), cwd: project, started: from + 3000, source: { subagent: { thread_spawn: {} } } });
	codexSessionFile(home, { id: randomUUID(), cwd: "/Users/someone/other", started: from + 2000 });
	codexSessionFile(home, { id: randomUUID(), cwd: project, started: from - 3_600_000 });
	codexSessionFile(home, { id: randomUUID(), cwd: project, started: until });
	// A first record over 64 KiB isn't read; nor is a file untouched since the launch.
	codexSessionFile(home, { id: randomUUID(), cwd: project, started: from + 2000, pad: "x".repeat(70 * 1024) });
	const stale = codexSessionFile(home, { id: randomUUID(), cwd: project, started: from + 2000 });
	utimesSync(stale, new Date(from - 120_000), new Date(from - 120_000));
	// A file name that doesn't carry the record's id.
	const other = codexSessionFile(home, { id: randomUUID(), cwd: project, started: from + 2000 });
	writeFileSync(other.replace(/[0-9a-f-]{36}\.jsonl$/, `${randomUUID()}.jsonl`), JSON.stringify({ payload: { id: randomUUID(), cwd: project, source: "cli", timestamp: new Date(from + 2000).toISOString() } }) + "\n");
	rmSync(other);
	assert.equal(await findCodexThread(home, project, from, until), mine);

	// Two in the window: Lokkit can't tell which, so neither.
	codexSessionFile(home, { id: randomUUID(), cwd: project, started: from + 5000 });
	assert.equal(await findCodexThread(home, project, from, until), undefined);
});

// ── Build sessions (M4a) ──

test("Build argv and cwd: a Build runs in its worktree with the Build prompt, its write limits and the first message", async (t) => {
	const { dir, sessions, waitFor, output, threads, inputs } = setup(t);
	const other = target(dir);
	const build = target(dir, "claude", { otherWorktrees: [other.worktree] });
	const started = await sessions.startBuild(1, PROJECT, build, "start", 80, 24);
	assert.deepEqual(started, { ok: true, session: { id: build.thread, cli: "claude", mode: "build", version: "9.9.9", expectedVersion: started.ok ? started.session.expectedVersion : "" } });
	const id = build.thread;
	assert.equal((await waitFor(id, /CWD (.+)\r/))[1], build.worktree);
	assert.equal((await waitFor(id, /LAST (.+)\r/))[1], FIRST_MESSAGES.start);
	assert.equal((await waitFor(id, /PROMPT (.+)\r/))[1], "BUILD-PROMPT");
	assert.equal((await waitFor(id, /PERMISSION (.+)\r/))[1], "dontAsk");
	const { filesystem } = JSON.parse((await waitFor(id, /SETTINGS (\{.*\})\r/))[1]!).sandbox;
	assert.deepEqual(filesystem.allowWrite, [build.worktree]);
	assert.deepEqual(filesystem.denyWrite.slice(0, 2), [PROJECT, other.worktree]);
	const conversation = (await waitFor(id, /START ([0-9a-f-]{36})/))[1]!;

	// Enter isn't a conversation in a Build (it can answer Claude Code's trust question): nothing is
	// saved, and the app hears of the input, to clear a needs-user marker.
	sessions.write(1, id, "x");
	assert.deepEqual(inputs, []);
	sessions.write(1, id, "yes\r");
	assert.deepEqual([inputs, threads.length], [[build.id], 0]);
	// The agent's first tool call shows it took the first message: the thread is saved, as its Build's.
	const token = tokenOf(output, id);
	assert.deepEqual(sessions.byToken(token), { id, project: PROJECT, cli: "claude", mode: "build", cwd: build.worktree, build: build.id });
	sessions.byToken(token);
	assert.equal(threads.length, 1, "saved once");
	const { lastActiveAt, ...saved } = threads[0]!.thread;
	assert.deepEqual(saved, { id, cli: "claude", mode: "build", build: build.id, createdAt: build.createdAt, claudeSessionId: conversation });
	assert.ok(lastActiveAt > build.createdAt);

	// One session per Build (invariant 5), and none through start or resume.
	for (const again of [build, { ...build, thread: randomUUID() }]) {
		assert.deepEqual(await sessions.resumeBuild(2, PROJECT, again, "resume", 80, 24), { ok: false, error: "That Build's session is already open." });
	}
	const viaStart = await sessions.start(1, PROJECT, { cli: "claude", mode: "build" as never, ...SIZE });
	assert.ok(!viaStart.ok && /Discuss and Plan only/.test(viaStart.error), JSON.stringify(viaStart));
	const viaResume = await sessions.resume(1, PROJECT, { ...threads[0]!.thread, id: randomUUID() }, 80, 24);
	assert.ok(!viaResume.ok && /Discuss and Plan only/.test(viaResume.error), JSON.stringify(viaResume));
	for (const bad of [{ id: "b-1" }, { id: "../x" }, { thread: "x" }, { cli: "gemini" as never }, { worktree: 5 as never }, { otherWorktrees: "x" as never }]) {
		assert.deepEqual(await sessions.startBuild(1, PROJECT, { ...target(dir), ...bad }, "start", 80, 24), { ok: false, error: "Lokkit can't open that Build." });
	}
	assert.deepEqual(await sessions.startBuild(1, PROJECT, target(dir), "merge" as never, 80, 24), { ok: false, error: "Lokkit can't open that Build." });
	assert.equal(sessions.size, 1);

	// Codex: the same folder, with workspace-write there and the first message last.
	writeFileSync(join(dir, "servers.json"), "[]");
	const codex = target(dir, "codex");
	const second = await sessions.startBuild(1, PROJECT, codex, "start", 80, 24);
	assert.ok(second.ok, JSON.stringify(second));
	assert.equal((await waitFor(codex.thread, /CWD (.+)\r/))[1], codex.worktree);
	assert.equal((await waitFor(codex.thread, /SANDBOX (.+)\r/))[1], "workspace-write");
	assert.equal((await waitFor(codex.thread, /DIR (.+)\r/))[1], codex.worktree);
	assert.equal((await waitFor(codex.thread, /LAST (.+)\r/))[1], FIRST_MESSAGES.start);
	assert.equal((await waitFor(codex.thread, /PROMPT (.+)\r/))[1], JSON.stringify("BUILD-PROMPT"));
	assert.doesNotMatch(output.get(codex.thread)!, /FIRST resume|THREAD/);
});

test("a refused preflight launches nothing", async (t) => {
	const { dir, sessions, output, threads, ended } = setup(t);
	writeFileSync(join(dir, "servers.json"), "[]");
	const refused = async (build: BuildTarget, error: RegExp, project = PROJECT) => {
		for (const open of [() => sessions.startBuild(1, project, build, "start", 80, 24), () => sessions.resumeBuild(1, project, { ...build, claudeSessionId: randomUUID(), codexThreadId: randomUUID() }, "resume", 80, 24),
			() => sessions.requestChanges(1, project, build, 80, 24)]) {
			const result = await open();
			assert.ok(!result.ok && error.test(result.error), JSON.stringify(result));
		}
		assert.deepEqual([sessions.size, output.size, threads.length, ended.length], [0, 0, 0, 0], "nothing started");
	};
	// The folder is gone, isn't under Lokkit's worktrees folder, or is another Build's or another project's.
	const gone = target(dir);
	rmSync(gone.worktree, { recursive: true });
	await refused(gone, /doesn't exist or can't be read/);
	const outside = join(dir, "elsewhere");
	mkdirSync(outside);
	await refused({ ...target(dir), worktree: outside }, /isn't one of Lokkit's own/);
	await refused({ ...target(dir), worktree: target(dir).worktree }, /isn't the worktree Lokkit made for it/);
	const otherProject = join(dir, "worktrees", "0".repeat(32), "b-000000000001");
	mkdirSync(otherProject, { recursive: true });
	await refused({ ...target(dir), id: "b-000000000001", worktree: otherProject }, /isn't the worktree Lokkit made for it/);
	// A link in place of the worktree, to a folder the agent chose.
	const linked = target(dir);
	rmSync(linked.worktree, { recursive: true });
	await run("/bin/ln", ["-s", outside, linked.worktree]);
	await refused(linked, /isn't one of Lokkit's own/);
	// The project folder itself can't be a Build's worktree.
	await refused({ ...target(dir), worktree: PROJECT }, /isn't one of Lokkit's own/);

	// Settings the agent could have written in its worktree, checked before every launch.
	for (const [cli, file, content, error] of [
		["claude", ".claude/settings.json", JSON.stringify({ permissions: { allow: ["Edit(//etc/**)"] } }), /settings\.json sets the permissions\.allow rule "Edit\(\/\/etc\/\*\*\)"/],
		["claude", ".claude/settings.local.json", JSON.stringify({ sandbox: { filesystem: { allowWrite: ["/"] } } }), /settings\.local\.json sets sandbox\.filesystem\.allowWrite/],
		["claude", ".claude/settings.json", "{ not json", /isn't valid JSON/],
		["codex", ".codex/rules/x.rules", "prefix_rule(pattern=[\"touch\"])\n", /x\.rules holds rules/],
	] as const) {
		const build = target(dir, cli);
		mkdirSync(join(build.worktree, file, ".."), { recursive: true });
		writeFileSync(join(build.worktree, file), content);
		await refused(build, error);
	}
	// The user's own settings refuse a Build as they do Discuss and Plan.
	mkdirSync(join(dir, "claude-config"));
	writeFileSync(join(dir, "claude-config", "settings.json"), JSON.stringify({ permissions: { additionalDirectories: ["/tmp"] } }));
	await refused(target(dir), /sets permissions\.additionalDirectories/);
	rmSync(join(dir, "claude-config"), { recursive: true });
	// A missing CLI, and a Codex whose servers can't be listed.
	rmSync(join(dir, "servers.json"));
	await refused(target(dir, "codex"), /codex mcp list --json` failed/);

	// Without a worktrees folder to check against, no Build starts.
	const bare = setup(t, {}, { worktrees: false });
	const none = await bare.sessions.startBuild(1, PROJECT, target(bare.dir), "start", 80, 24);
	assert.ok(!none.ok && /no worktrees folder/.test(none.error), JSON.stringify(none));
	assert.deepEqual([bare.sessions.size, bare.output.size], [0, 0]);
});

test("a preflight that refuses request changes leaves the running Build alone", async (t) => {
	const { dir, sessions, waitFor, ended } = setup(t);
	const build = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start", 80, 24)).ok);
	const pid = Number((await waitFor(build.thread, /PID (\d+)/))[1]);
	// The agent wrote a settings file while it ran.
	mkdirSync(join(build.worktree, ".claude"));
	writeFileSync(join(build.worktree, ".claude", "settings.json"), JSON.stringify({ permissions: { additionalDirectories: ["/etc"] } }));
	const refused = await sessions.requestChanges(1, PROJECT, build, 80, 24);
	assert.ok(!refused.ok && refused.running === true && /sets permissions\.additionalDirectories/.test(refused.error), JSON.stringify(refused));
	// Another window, or another Build's target with this thread, is refused the same way.
	const elsewhere = await sessions.requestChanges(2, PROJECT, build, 80, 24);
	assert.ok(!elsewhere.ok && elsewhere.running === true && /open in another window/.test(elsewhere.error), JSON.stringify(elsewhere));
	const mismatched = await sessions.requestChanges(1, PROJECT, { ...target(dir), thread: build.thread }, 80, 24);
	assert.ok(!mismatched.ok && mismatched.running === true && /isn't this Build's/.test(mismatched.error), JSON.stringify(mismatched));
	assert.deepEqual([alive(pid), sessions.size, ended.length], [true, 1, 0]);
});

test("resume and the fresh-start fallback", async (t) => {
	const { dir, sessions, waitFor, output, threads } = setup(t);
	writeFileSync(join(dir, "servers.json"), "[]");
	// Claude with a saved conversation continues it, with the resume message.
	const saved = randomUUID();
	const build = target(dir, "claude", { claudeSessionId: saved });
	const resumed = await sessions.resumeBuild(1, PROJECT, build, "resume", 80, 24);
	assert.ok(resumed.ok && resumed.session.mode === "build", JSON.stringify(resumed));
	assert.equal((await waitFor(build.thread, /RESUME ([0-9a-f-]{36})/))[1], saved);
	assert.equal((await waitFor(build.thread, /LAST (.+)\r/))[1], FIRST_MESSAGES.resume);
	assert.equal((await waitFor(build.thread, /CWD (.+)\r/))[1], build.worktree);
	await sessions.close(1, build.thread);
	assert.equal(threads.at(-1)!.thread.claudeSessionId, saved, "a resumed thread is saved again at exit");

	// Claude that ended before its agent took the first message saved no conversation: a new one, in the same worktree.
	const early = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, early, "start", 80, 24)).ok);
	const first = (await waitFor(early.thread, /START ([0-9a-f-]{36})/))[1]!;
	sessions.write(1, early.thread, "\r");
	await sessions.close(1, early.thread);
	assert.equal(threads.some((e) => e.thread.id === early.thread), false, "no conversation was saved");
	output.delete(early.thread);
	assert.ok((await sessions.resumeBuild(1, PROJECT, early, "resume", 80, 24)).ok);
	const second = (await waitFor(early.thread, /START ([0-9a-f-]{36})/))[1]!;
	assert.notEqual(second, first);
	assert.equal((await waitFor(early.thread, /LAST (.+)\r/))[1], FIRST_MESSAGES.resume);
	assert.equal((await waitFor(early.thread, /CWD (.+)\r/))[1], early.worktree);
	assert.doesNotMatch(output.get(early.thread)!, /RESUME/);
	await sessions.close(1, early.thread);
	// startBuild never continues a conversation, even a saved one.
	output.delete(early.thread);
	assert.ok((await sessions.startBuild(1, PROJECT, { ...early, claudeSessionId: saved }, "start", 80, 24)).ok);
	assert.notEqual((await waitFor(early.thread, /START ([0-9a-f-]{36})/))[1], saved);
	await sessions.close(1, early.thread);

	// Codex with a thread id resumes it; the id precedes the message.
	const codexId = randomUUID();
	const codex = target(dir, "codex", { codexThreadId: codexId });
	assert.ok((await sessions.resumeBuild(1, PROJECT, codex, "changes", 80, 24)).ok);
	await waitFor(codex.thread, /FIRST resume/);
	assert.equal((await waitFor(codex.thread, /THREAD (.+)\r/))[1], codexId);
	assert.equal((await waitFor(codex.thread, /LAST (.+)\r/))[1], FIRST_MESSAGES.changes);
	await sessions.close(1, codex.thread);
	assert.equal(threads.at(-1)!.thread.codexThreadId, codexId);
	// Dismiss proposal resumes the same conversation with its own message (MF6).
	output.delete(codex.thread);
	assert.ok((await sessions.resumeBuild(1, PROJECT, codex, "dismissed", 80, 24)).ok);
	assert.equal((await waitFor(codex.thread, /THREAD (.+)\r/))[1], codexId);
	assert.equal((await waitFor(codex.thread, /LAST (.+)\r/))[1], FIRST_MESSAGES.dismissed);
	await sessions.close(1, codex.thread);

	// Codex without one starts fresh; a Claude id on the record doesn't count for Codex.
	const unknown = target(dir, "codex", { claudeSessionId: saved });
	assert.ok((await sessions.resumeBuild(1, PROJECT, unknown, "resume", 80, 24)).ok);
	assert.equal((await waitFor(unknown.thread, /LAST (.+)\r/))[1], FIRST_MESSAGES.resume);
	assert.equal((await waitFor(unknown.thread, /CWD (.+)\r/))[1], unknown.worktree);
	assert.doesNotMatch(output.get(unknown.thread)!, /FIRST resume|THREAD/);
	// Its id is then found in Codex's session files by the folder it ran in: the worktree, not the project.
	const token = (await waitFor(unknown.thread, /TOKEN ("[0-9a-f]{64}")/))[1]!;
	assert.equal(sessions.byToken(JSON.parse(token))!.cwd, unknown.worktree);
	codexSessionFile(join(dir, "codex-home"), { id: randomUUID(), cwd: PROJECT, started: Date.now() });
	const found = randomUUID();
	codexSessionFile(join(dir, "codex-home"), { id: found, cwd: unknown.worktree, started: Date.now() });
	await sessions.close(1, unknown.thread);
	const last = threads.at(-1)!.thread;
	assert.deepEqual([last.id, last.mode, last.build, last.codexThreadId], [unknown.thread, "build", unknown.id, found]);
});

test("request changes relaunches with the fixed message", async (t) => {
	const { dir, sessions, waitFor, output, threads, ended, exits } = setup(t);
	const build = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start", 80, 24)).ok);
	const id = build.thread;
	const pid = Number((await waitFor(id, /PID (\d+)/))[1]);
	const conversation = (await waitFor(id, /START ([0-9a-f-]{36})/))[1]!;
	const token = tokenOf(output, id);
	assert.ok(sessions.byToken(token), "the agent called a tool, so its conversation exists");

	output.delete(id);
	const changed = await sessions.requestChanges(1, PROJECT, build, 100, 30);
	assert.ok(changed.ok && changed.session.id === id && changed.session.mode === "build", JSON.stringify(changed));
	assert.equal(alive(pid), false, "the old process ended before the new one started");
	const next = Number((await waitFor(id, /PID (\d+)/))[1]);
	assert.notEqual(next, pid);
	assert.equal((await waitFor(id, /RESUME ([0-9a-f-]{36})/))[1], conversation);
	assert.equal((await waitFor(id, /LAST (.+)\r/))[1], FIRST_MESSAGES.changes);
	assert.equal(FIRST_MESSAGES.changes, "The user asked for changes. Call Lokkit's get_build tool to read them.");
	assert.equal((await waitFor(id, /CWD (.+)\r/))[1], build.worktree);
	// A new token for the new process; the old one is dead. The Build never looked paused.
	assert.equal(sessions.byToken(token), undefined);
	assert.equal(sessions.byToken(tokenOf(output, id))!.build, build.id);
	assert.deepEqual([ended, exits, sessions.size], [[], [], 1]);
	assert.equal(threads.at(-1)!.thread.claudeSessionId, conversation);

	// A live session whose agent never took its first message has nothing to continue: a new conversation.
	const quiet = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, quiet, "start", 80, 24)).ok);
	const before = (await waitFor(quiet.thread, /START ([0-9a-f-]{36})/))[1]!;
	output.delete(quiet.thread);
	assert.ok((await sessions.requestChanges(1, PROJECT, quiet, 80, 24)).ok);
	assert.notEqual((await waitFor(quiet.thread, /START ([0-9a-f-]{36})/))[1], before);
	assert.equal((await waitFor(quiet.thread, /LAST (.+)\r/))[1], FIRST_MESSAGES.changes);
	assert.doesNotMatch(output.get(quiet.thread)!, /RESUME/);

	// With no session running, it opens the Build with the same message.
	const paused = target(dir, "claude", { claudeSessionId: conversation });
	assert.ok((await sessions.requestChanges(1, PROJECT, paused, 80, 24)).ok);
	assert.equal((await waitFor(paused.thread, /RESUME ([0-9a-f-]{36})/))[1], conversation);
	assert.equal((await waitFor(paused.thread, /LAST (.+)\r/))[1], FIRST_MESSAGES.changes);
});

test("a Build session's tagged daemon ends on close, and the app hears that the Build is paused", async (t) => {
	const { dir, sessions, waitFor, ended, exits } = setup(t);
	const exited = () => exits.map((e) => e.id);
	writeFileSync(join(dir, "orphan"), "");
	const build = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start", 80, 24)).ok);
	const orphan = Number((await waitFor(build.thread, /ORPHAN (\d+)/))[1]);
	t.after(() => { if (alive(orphan)) process.kill(orphan, "SIGKILL"); });
	for (const deadline = Date.now() + 2000; await parentOf(orphan) !== 1 && Date.now() < deadline;) await pause(20);
	assert.equal(await parentOf(orphan), 1, "the test process really is an orphan");
	assert.equal(sessions.live(build.thread), true);
	await sessions.close(1, build.thread);
	assert.equal(sessions.live(build.thread), false, "the Build shows as paused");
	for (const deadline = Date.now() + 2000; alive(orphan) && Date.now() < deadline;) await pause(20);
	assert.equal(alive(orphan), false, "the orphan is gone");
	assert.deepEqual(ended, [{ owner: 1, project: PROJECT, build: build.id }], "sent for a closed session too");
	assert.deepEqual(exited(), [], "a closed session's exit isn't forwarded");
	rmSync(join(dir, "orphan"));

	// endBuild ends a Build's session from any window and returns once its process is gone: before a merge or a discard.
	const other = target(dir);
	assert.ok((await sessions.startBuild(2, PROJECT, other, "start", 80, 24)).ok);
	const pid = Number((await waitFor(other.thread, /PID (\d+)/))[1]);
	await sessions.endBuild(other.thread);
	assert.deepEqual([alive(pid), sessions.size], [false, 0]);
	assert.deepEqual(ended.at(-1), { owner: 2, project: PROJECT, build: other.id });
	await sessions.endBuild(other.thread);
	// It ends Builds only: a Discuss session carries on.
	const discuss = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(discuss.ok);
	await sessions.endBuild(discuss.session.id);
	assert.equal(sessions.size, 1);

	// A Build session that exits by itself tells the window and the app.
	const third = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, third, "start", 80, 24)).ok);
	await waitFor(third.thread, /PID/);
	sessions.write(1, third.thread, "\x04");
	for (const deadline = Date.now() + 5000; !exited().length && Date.now() < deadline;) await pause(20);
	assert.deepEqual(exited(), [third.thread]);
	assert.deepEqual(ended.at(-1), { owner: 1, project: PROJECT, build: third.id });
});

test("notify: only a Build session whose process exits on its own is stopped; close, Stop, a restart, a window closing and quit are not", async (t) => {
	const { dir, sessions, waitFor, ended, stopped } = setup(t);
	const waitEnded = async (count: number) => {
		for (const deadline = Date.now() + 5000; ended.length < count && Date.now() < deadline;) await pause(20);
		assert.equal(ended.length, count);
	};
	// Exits on its own: stopped once, after buildEnded.
	const own = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, own, "start", 80, 24)).ok);
	await waitFor(own.thread, /PID/);
	sessions.write(1, own.thread, "\x04");
	await waitEnded(1);
	assert.deepEqual(stopped, [{ owner: 1, project: PROJECT, build: own.id }]);

	// Close (the Stop button closes the session) and endBuild (merge, discard).
	const closed = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, closed, "start", 80, 24)).ok);
	await waitFor(closed.thread, /PID/);
	await sessions.close(1, closed.thread);
	const ending = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, ending, "start", 80, 24)).ok);
	await waitFor(ending.thread, /PID/);
	await sessions.endBuild(ending.thread);
	// A restart (Request changes) ends the process on purpose.
	const restarted = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, restarted, "start", 80, 24)).ok);
	await waitFor(restarted.thread, /PID/);
	assert.ok((await sessions.requestChanges(1, PROJECT, restarted, 80, 24)).ok);
	// A window closing, then quit.
	const windowed = target(dir);
	assert.ok((await sessions.startBuild(2, PROJECT, windowed, "start", 80, 24)).ok);
	await waitFor(windowed.thread, /PID/);
	await sessions.closeOwner(2, { final: true });
	await sessions.closeAll();
	assert.equal(stopped.length, 1, "none of these is stopped");

	// Discuss and Plan never notify.
	const plain = setup(t);
	const discuss = await plain.sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(discuss.ok);
	await plain.waitFor(discuss.session.id, /PID/);
	plain.sessions.write(1, discuss.session.id, "\x04");
	for (const deadline = Date.now() + 5000; !plain.exits.length && Date.now() < deadline;) await pause(20);
	assert.equal(plain.exits.length, 1);
	assert.deepEqual(plain.stopped, []);
});

test("row 64: startBuild, resumeBuild and a restart each tell the app once, with the session already live", async (t) => {
	const { dir, sessions, waitFor, started, watch } = setup(t);
	const build = target(dir);
	watch.set(build.id, build.thread);
	const once = { owner: 1, project: PROJECT, build: build.id, live: true };
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start", 80, 24)).ok);
	assert.deepEqual(started, [once], "startBuild");
	await waitFor(build.thread, /PID/);
	await sessions.close(1, build.thread);
	assert.equal(started.length, 1, "closing sends none");
	assert.ok((await sessions.resumeBuild(1, PROJECT, build, "resume", 80, 24)).ok);
	assert.deepEqual(started, [once, once], "resumeBuild");
	await waitFor(build.thread, /PID/);
	assert.ok((await sessions.requestChanges(1, PROJECT, build, 80, 24)).ok);
	assert.deepEqual(started, [once, once, once], "a Request changes restart");
	// A Discuss session isn't a Build: nothing is sent.
	assert.ok((await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE })).ok);
	assert.equal(started.length, 3);
});

// Scratch worktrees (ADR-0017). The paths needn't exist: a launch carries the final path before the
// worktree is made. They sit outside the project and every temp folder, as a launch requires.
const SCRATCH_ROOT = "/lokkit-test-home/.lokkit/worktrees";
function fakeScratch(remove: (project: string, thread: string) => Promise<void> = async () => {}) {
	const removed: [string, string][] = [];
	const scratch: ScratchLifetime = {
		paths: (project, thread) => ({ path: join(SCRATCH_ROOT, projectKey(project), `s-${thread}`) }),
		remove: async (project, thread) => {
			removed.push([project, thread]);
			await remove(project, thread);
		},
	};
	return { scratch, removed, path: (thread: string) => scratch.paths(PROJECT, thread).path };
}
const until = async (check: () => boolean) => {
	for (const deadline = Date.now() + 10_000; Date.now() < deadline;) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	assert.fail("timed out");
};

test("invariant 2: a Discuss or Plan launch carries its own scratch path, and the session's end removes the scratch worktree", async (t) => {
	const fake = fakeScratch();
	const { sessions, waitFor, dir } = setup(t, {}, { scratch: fake.scratch });
	writeFileSync(join(dir, "servers.json"), "[]");
	const claude = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(claude.ok);
	const settings = JSON.parse((await waitFor(claude.session.id, /SETTINGS (\{.*\})\r?\n/))[1]!);
	assert.deepEqual(settings.sandbox.filesystem, { allowWrite: [fake.path(claude.session.id)], denyWrite: [PROJECT, join(process.env.HOME!, ".npm", "_logs")] });
	const codex = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan", ...SIZE });
	assert.ok(codex.ok);
	const profile = (await waitFor(codex.session.id, /PROFILE (.*)\r?\n/))[1]!;
	assert.ok(profile.includes(`${JSON.stringify(fake.path(codex.session.id))}="write"`), profile);
	assert.deepEqual(sessions.threads(PROJECT).sort(), [claude.session.id, codex.session.id].sort());

	assert.deepEqual(fake.removed, [], "nothing is removed while the sessions run");
	await sessions.close(1, claude.session.id);
	await until(() => fake.removed.length === 1);
	assert.deepEqual(fake.removed, [[PROJECT, claude.session.id]]);
	await sessions.closeOwner(1, { final: false });
	await until(() => fake.removed.length === 2);
	assert.deepEqual(fake.removed[1], [PROJECT, codex.session.id], "a window closing removes its sessions' scratch worktrees");
});

test("Switch to Plan keeps the scratch worktree; the session's end then removes it once", async (t) => {
	const fake = fakeScratch();
	const { sessions, waitFor } = setup(t, {}, { scratch: fake.scratch });
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(started.ok);
	const id = started.session.id;
	await waitFor(id, /SETTINGS/);
	assert.ok(sessions.write(1, id, "hello\r"));
	const switched = await sessions.switchToPlan(1, id, SIZE.cols, SIZE.rows);
	assert.ok(switched.ok, switched.ok ? "" : switched.error);
	await waitFor(id, /RESUME/);
	assert.ok((await waitFor(id, /SETTINGS (\{.*\})\r?\n[\s\S]*SETTINGS (\{.*\})\r?\n/))[2]!.includes(fake.path(id)), "the Plan launch carries the same path");
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.deepEqual(fake.removed, []);
	await sessions.close(1, id);
	await until(() => fake.removed.length === 1);
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.deepEqual(fake.removed, [[PROJECT, id]]);
});

test("a failed scratch removal is reported once, and quitting waits for removals", async (t) => {
	const failing = fakeScratch(async () => { throw new Error("git worktree remove failed: busy"); });
	const one = setup(t, {}, { scratch: failing.scratch });
	const started = await one.sessions.start(1, PROJECT, { cli: "claude", mode: "plan", ...SIZE });
	assert.ok(started.ok);
	await one.waitFor(started.session.id, /SETTINGS/);
	await one.sessions.close(1, started.session.id);
	await until(() => one.scratchFailures.length === 1);
	assert.deepEqual(one.scratchFailures, [{ project: PROJECT, thread: started.session.id, error: "git worktree remove failed: busy" }]);
	assert.equal(failing.removed.length, 1, "not tried again");

	let done = false;
	const slow = fakeScratch(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); done = true; });
	const two = setup(t, {}, { scratch: slow.scratch });
	const other = await two.sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(other.ok);
	await two.waitFor(other.session.id, /SETTINGS/);
	await two.sessions.closeAll();
	assert.equal(done, true, "closeAll returned after the removal ended");
});

test("invariant 3: a Build session carries no scratch path, and its end removes no scratch worktree", async (t) => {
	const fake = fakeScratch();
	const { sessions, waitFor, dir, ended } = setup(t, {}, { scratch: fake.scratch });
	const build = target(dir);
	const started = await sessions.startBuild(1, PROJECT, build, "start", 80, 24);
	assert.ok(started.ok, started.ok ? "" : started.error);
	const settings = JSON.parse((await waitFor(build.thread, /SETTINGS (\{.*\})\r?\n/))[1]!);
	assert.ok(!JSON.stringify(settings).includes(SCRATCH_ROOT));
	assert.deepEqual(sessions.threads(PROJECT), [], "a sweep doesn't keep a Build's thread: it never touches a Build's worktree");
	await sessions.close(1, build.thread);
	await until(() => ended.length === 1);
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.deepEqual(fake.removed, []);
});

// ── Opening the planner for a Build's plan change (ADR-0018) ──

const PLANNER = PLANNER_FIRST_MESSAGES.planChange;
const savedThread = (extra: Partial<ThreadInfo>): ThreadInfo =>
	({ id: randomUUID(), cli: "claude", mode: "discuss", createdAt: "2026-12-01T10:00:00.000Z", lastActiveAt: "2026-12-01T11:00:00.000Z", ...extra });

test("openPlanner: a closed thread resumes with the planChange message; Claude in Plan, Codex in its saved mode", async (t) => {
	const { dir, sessions, waitFor, threads } = setup(t);
	writeFileSync(join(dir, "servers.json"), "[]");
	const claude = savedThread({ claudeSessionId: randomUUID() });
	const opened = await sessions.openPlanner(1, PROJECT, claude, 80, 24);
	assert.ok(opened.ok, JSON.stringify(opened));
	assert.deepEqual([opened.session.id, opened.session.mode], [claude.id, "plan"]);
	await waitFor(claude.id, new RegExp(`RESUME ${claude.claudeSessionId}`));
	await waitFor(claude.id, /PROMPT PLAN-PROMPT/);
	await waitFor(claude.id, new RegExp(`LAST ${PLANNER}`));
	assert.deepEqual(threads.filter((e) => e.thread.id === claude.id).map((e) => [e.thread.mode, e.thread.claudeSessionId]), [["plan", claude.claudeSessionId]], "saved in Plan, with its conversation");

	const codex = savedThread({ cli: "codex", codexThreadId: randomUUID() });
	const reopened = await sessions.openPlanner(1, PROJECT, codex, 80, 24);
	assert.ok(reopened.ok, JSON.stringify(reopened));
	assert.equal(reopened.session.mode, "discuss");
	await waitFor(codex.id, /FIRST resume/);
	await waitFor(codex.id, new RegExp(`THREAD ${codex.codexThreadId}`));
	await waitFor(codex.id, new RegExp(`LAST ${PLANNER}`));
	assert.deepEqual(await sessions.openPlanner(2, PROJECT, codex, 80, 24), { ok: false, error: "The planner is open in another window. Close it there first.", running: true });
});

test("openPlanner: a live planner in this window ends first and starts again in the same conversation", async (t) => {
	const { sessions, waitFor, exits, threads } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(started.ok);
	const { id } = started.session;
	const oldPid = Number((await waitFor(id, /PID (\d+)/))[1]);
	const conversation = (await waitFor(id, /START (\S+)/))[1]!;
	sessions.write(1, id, "hello\r");
	const saved = threads.at(-1)!.thread;

	const opened = await sessions.openPlanner(1, PROJECT, saved, 80, 24);
	assert.ok(opened.ok, JSON.stringify(opened));
	assert.equal(opened.session.mode, "plan");
	assert.throws(() => process.kill(oldPid, 0), "the old process exited first");
	await waitFor(id, new RegExp(`RESUME ${conversation}`));
	await waitFor(id, new RegExp(`LAST ${PLANNER}`));
	assert.deepEqual(exits.filter((e) => e.id === id), [], "a restart isn't an exit");
	assert.equal(threads.at(-1)!.thread.mode, "plan");
	assert.equal(sessions.live(id), true);
});

test("openPlanner: a thread with no conversation to resume starts a new one under the same thread id, in Plan", async (t) => {
	const { dir, sessions, waitFor } = setup(t);
	writeFileSync(join(dir, "servers.json"), "[]");
	const claude = savedThread({ mode: "discuss" });
	const opened = await sessions.openPlanner(1, PROJECT, claude, 80, 24);
	assert.ok(opened.ok, JSON.stringify(opened));
	assert.deepEqual([opened.session.id, opened.session.mode], [claude.id, "plan"]);
	await waitFor(claude.id, /START [0-9a-f-]{36}/);
	await waitFor(claude.id, new RegExp(`LAST ${PLANNER}`));

	const codex = savedThread({ cli: "codex", mode: "discuss" });
	const fresh = await sessions.openPlanner(1, PROJECT, codex, 80, 24);
	assert.ok(fresh.ok, JSON.stringify(fresh));
	assert.equal(fresh.session.mode, "plan", "a new Codex conversation plans");
	await waitFor(codex.id, /PROMPT "PLAN-PROMPT"/);
	assert.doesNotMatch((await waitFor(codex.id, /FIRST (\S+)/))[1]!, /resume/);
	await waitFor(codex.id, new RegExp(`LAST ${PLANNER}`));
});

test("openPlanner refuses a Build's thread and holds nothing", async (t) => {
	const { sessions } = setup(t);
	for (const bad of [savedThread({ mode: "build" as never, claudeSessionId: randomUUID() }), savedThread({ build: "b-000000000001", claudeSessionId: randomUUID() })]) {
		assert.deepEqual(await sessions.openPlanner(1, PROJECT, bad, 80, 24), { ok: false, error: "A Build's thread isn't a planner. Lokkit opens the thread that wrote the plan." });
	}
	assert.deepEqual(await sessions.openPlanner(1, PROJECT, savedThread({ id: "../x" }), 80, 24), { ok: false, error: "Lokkit can't open that planner." });
	assert.equal(sessions.size, 0);
});

// ── Keys typed during a relaunch (row 47) ──

const count = (text: string, part: string) => text.split(part).length - 1;

test("keys typed during a relaunch reach the new process once", async (t) => {
	const { dir, sessions, waitFor, output } = setup(t);
	// The old process prints as it ends, as Claude Code can; the new one echoes input.
	writeFileSync(join(dir, "slowexit"), "");
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(started.ok);
	const { id } = started.session;
	const oldPid = Number((await waitFor(id, /PID (\d+)/))[1]);
	await waitFor(id, /SETTINGS/);
	await pause(300);
	rmSync(join(dir, "slowexit"));
	sessions.write(1, id, "first\r");
	await waitFor(id, /first/);

	const switching = sessions.switchToPlan(1, id, 80, 24);
	assert.equal(sessions.write(1, id, "typed-"), true, "held");
	assert.equal(sessions.write(1, id, "while-restarting\r"), true);
	// A second restart, refused while this one runs, leaves the held keys alone.
	assert.equal((await sessions.switchToPlan(1, id, 80, 24)).ok, false);
	const switched = await switching;
	assert.ok(switched.ok, JSON.stringify(switched));
	assert.equal(alive(oldPid), false);
	assert.match(output.get(id)!, /BYE/, "the old process had output while it ended");
	await waitFor(id, /RESUME [\s\S]*typed-while-restarting/);
	sessions.write(1, id, "control-line\r");
	await waitFor(id, /control-line[\s\S]*control-line/);
	const text = output.get(id)!;
	assert.equal(count(text, "typed-while-restarting"), count(text, "control-line"), "written once, as a key typed normally is");
	// Every copy comes after the new process's first output: the old one never got them.
	assert.ok(text.indexOf("typed-while-restarting") > text.lastIndexOf(`PID `), "only the new process got them");
	assert.notEqual(text.lastIndexOf("PID "), text.indexOf(`PID ${oldPid}`));
});

test("keys held during a relaunch are capped at 64 KiB, and dropped with the refusal when the relaunch fails", async (t) => {
	const { dir, sessions, waitFor, output } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss", ...SIZE });
	assert.ok(started.ok);
	const { id } = started.session;
	await waitFor(id, /PID/);
	sessions.write(1, id, "first\r");
	await waitFor(id, /first/);
	mkdirSync(join(dir, "claude-config"));
	writeFileSync(join(dir, "claude-config", "settings.json"), JSON.stringify({ sandbox: { excludedCommands: ["git"] } }));

	const switching = sessions.switchToPlan(1, id, 80, 24);
	assert.equal(sessions.write(1, id, "x".repeat(MAX_HELD_INPUT)), true);
	assert.equal(sessions.write(1, id, "y"), false, "past the limit");
	sessions.write(1, id, "");
	const refused = await switching;
	assert.ok(!refused.ok);
	assert.match(refused.error, /excludedCommands[\s\S]*The keys you typed while it restarted were dropped\.$/);
	assert.equal(refused.running, true);
	// Discuss carries on, and nothing held reaches it.
	sessions.write(1, id, "after\r");
	await waitFor(id, /after[\s\S]*after/);
	assert.doesNotMatch(output.get(id)!, /xxxx/);

	// A refusal with nothing typed says nothing about keys; a closed session holds nothing.
	const again = await sessions.switchToPlan(1, id, 80, 24);
	assert.ok(!again.ok && !again.error.includes("keys"));
	await sessions.close(1, id);
	assert.equal(sessions.write(1, id, "late"), false);
});

// ── Row 37: detached orphans found by their cwd (ADR-0003, ADR-0016: Lokkit ends only its own sessions' processes) ──

test("row 37: an orphan is ended only if its parent is launchd, it started after the CLI, and its cwd is in the session's own folder", async () => {
	const WT = "/Users/x/.lokkit/worktrees/0123/b-1";
	const APP = "/Users/x/app";
	const tree: TreeProc[] = [
		{ pid: 100, ppid: 50, pgid: 100, elapsed: 60 }, // the CLI
		{ pid: 201, ppid: 1, pgid: 201, elapsed: 10 }, // leads its group, cwd below the worktree: ended with its group
		{ pid: 202, ppid: 1, pgid: 150, elapsed: 60 }, // doesn't lead its group, same second as the CLI: ended alone
		{ pid: 203, ppid: 1, pgid: 203, elapsed: 10 }, // cwd under the project
		{ pid: 204, ppid: 55, pgid: 204, elapsed: 10 }, // another parent
		{ pid: 205, ppid: 1, pgid: 205, elapsed: 61 }, // started before the CLI
		{ pid: 206, ppid: 1, pgid: 206, elapsed: 10 }, // a sibling worktree whose name starts with this one's
		{ pid: 207, ppid: 1, pgid: 207, elapsed: 10 }, // already found by the tag
		{ pid: 208, ppid: 1, pgid: 208, elapsed: 10 }, // a cwd with a newline that fakes another process's lines
		{ pid: 209, ppid: 1, pgid: 209, elapsed: 10 }, // lsof fails
		{ pid: 210, ppid: 1, pgid: 210, elapsed: 10 }, // lsof answers for another pid
	];
	const cwds: Record<number, string> = {
		201: `p201\nfcwd\nn${WT}/sub\n`, 202: `p202\nfcwd\nn${WT}\n`, 203: `p203\nfcwd\nn${APP}/src\n`, 204: `p204\nfcwd\nn${WT}\n`,
		205: `p205\nfcwd\nn${WT}\n`, 206: `p206\nfcwd\nn${WT}0\n`, 207: `p207\nfcwd\nn${WT}\n`, 208: `p208\nfcwd\nn/tmp/x\np299\nfcwd\nn${WT}\n`,
		210: `p999\nfcwd\nn${WT}\n`,
	};
	const asked: number[] = [];
	const cwdOf = async (pid: number) => {
		asked.push(pid);
		if (pid === 209) throw new Error("lsof failed");
		return cwds[pid] ?? "";
	};
	const found = await cwdOrphans(tree, 100, new Set([207]), WT, APP, cwdOf);
	assert.deepEqual(found, [{ pid: 201, pgid: 201 }, { pid: 202, pgid: 150, alone: true }]);
	assert.deepEqual(asked, [201, 202, 203, 206, 208, 209, 210], "lsof runs only for the fenced candidates: not for another parent, an earlier start or a known pid");

	// A folder that is, holds or sits in the project matches nothing; nor does a CLI missing from the tree.
	for (const folder of [APP, `${APP}/sub`, "/Users/x"]) assert.deepEqual(await cwdOrphans(tree, 100, new Set(), folder, APP, cwdOf), [], folder);
	assert.deepEqual(await cwdOrphans(tree, 4242, new Set(), WT, APP, cwdOf), []);

	// At most 64 candidates, one lsof each.
	const many: TreeProc[] = [{ pid: 100, ppid: 50, pgid: 100, elapsed: 60 }, ...Array.from({ length: 70 }, (_, i) => ({ pid: 300 + i, ppid: 1, pgid: 300 + i, elapsed: 1 }))];
	let calls = 0;
	await cwdOrphans(many, 100, new Set(), WT, APP, async () => (calls++, ""));
	assert.equal(calls, 64);
});

test("row 37: lsof and ps output is read as exact fields and numbers only", () => {
	assert.equal(parseCwd("p7\nfcwd\nn/a b/c\n", 7), "/a b/c");
	for (const bad of ["", "p7\nfcwd\n", "p8\nfcwd\nn/a\n", "p7\nfcwd\nnrelative\n", "p7\nftxt\nn/a\n", "p7\nfcwd\nn/a\nb\n", "p7\nfcwd\nn/a\np8\nfcwd\nn/b\n"]) {
		assert.equal(parseCwd(bad, 7), undefined, JSON.stringify(bad));
	}
	assert.deepEqual(parseTree("  1     0     1 3-04:05:06\n 42     1    42    01:02\n 43 1 43 1:00:00\nnoise\n 44 1 44 x:00\n"), [
		{ pid: 1, ppid: 0, pgid: 1, elapsed: ((3 * 24 + 4) * 60 + 5) * 60 + 6 },
		{ pid: 42, ppid: 1, pgid: 42, elapsed: 62 },
		{ pid: 43, ppid: 1, pgid: 43, elapsed: 3600 },
	]);
});

test("M6: readLoginPath runs the login shell with stdin closed and a minimal env, and ends it after the time limit", async (t) => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-login-")));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const shell = (name: string, body: string) => {
		writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
		chmodSync(join(dir, name), 0o755);
		return join(dir, name);
	};
	// Noise before and after the marked line; the script runs with the env it got.
	const good = shell("good", 'echo "Welcome"; PATH=/a:/b; eval "$2"; echo "bye"');
	const env = { HOME: "/h", USER: "u", SHELL: good, PATH: "/usr/bin", SECRET: "s" };
	assert.deepEqual(await readLoginPath(good, env), { path: "/a:/b" });
	// -lic, stdin closed, HOME, USER and SHELL only.
	const loud = shell("loud", 'printf "LOKKIT_LOGIN_PATH=%s\\n" "$1:${SECRET:-nosecret}:$HOME:$USER:$SHELL:$(if read x; then echo open; else echo closed; fi)"');
	assert.deepEqual(await readLoginPath(loud, env), { path: `-lic:nosecret:/h:u:${good}:closed` });
	assert.deepEqual(await readLoginPath(shell("silent", "exit 0"), env), { error: "it printed no PATH" });
	assert.match(JSON.stringify(await readLoginPath(shell("fails", "exit 3"), env)), /exited with code 3/);
	assert.match(JSON.stringify(await readLoginPath(join(dir, "missing"), env)), /couldn't start/);
	// A shell that hangs: its group is ended at the limit, and the read gives the reason.
	const pidFile = join(dir, "pid");
	const slow = shell("slow", `echo $$ > '${pidFile}'; sleep 600 & sleep 600`);
	const before = Date.now();
	const result = await readLoginPath(slow, env, 1500);
	assert.ok(Date.now() - before < 5000);
	assert.deepEqual(result, { error: `${slow} took over 1.5 s` });
	const group = Number(readFileSync(pidFile, "utf8"));
	await pause(200);
	assert.throws(() => process.kill(-group, 0), /ESRCH/, "nothing of the shell's group is left");
});

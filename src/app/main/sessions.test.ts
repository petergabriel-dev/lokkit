import { strict as assert } from "node:assert";
import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { killGroup, Sessions } from "./sessions.ts";

// Fake CLIs: print what Lokkit launched them with, then echo input until killed. `exec cat` keeps
// the PID, so the printed PID is the process Lokkit must end.
const FAKE_CLAUDE = `#!/bin/sh
if [ "$1" = "--version" ]; then echo "9.9.9 (Claude Code)"; exit 0; fi
echo "PID $$"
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
  esac
  prev="$a"
done
exec cat
`;
const FAKE_CODEX = `#!/bin/sh
if [ "$1" = "--version" ]; then echo "codex-cli 0.175.0"; exit 0; fi
case "$*" in *"mcp list --json"*) [ -f "$(dirname "$0")/slow" ] && sleep 1; exec cat "$(dirname "$0")/servers.json" ;; esac
echo "PID $$"
echo "FIRST $1"
echo "CLI-ENV-TOKEN \${LOKKIT_TOKEN:-none}"
for a in "$@"; do case "$a" in mcp_servers.*.enabled=false) echo "OFF $a" ;; developer_instructions=*) echo "PROMPT \${a#developer_instructions=}" ;; mcp_servers.lokkit.env.LOKKIT_TOKEN=*) echo "TOKEN \${a#*=}" ;; esac; done
exec cat
`;

const PROJECT = realpathSync(fileURLToPath(new URL("../../..", import.meta.url)));
const PROMPTS = { discuss: "DISCUSS-PROMPT", plan: "PLAN-PROMPT", combined: "COMBINED-PROMPT" };
const SIZE = { cols: 80, rows: 24 };

function setup(t: { after(fn: () => unknown): void }, envExtra: Record<string, string> = {}) {
	const dir = mkdtempSync(join(tmpdir(), "lokkit-sessions-"));
	for (const [name, body] of [["claude", FAKE_CLAUDE], ["codex", FAKE_CODEX]] as const) {
		writeFileSync(join(dir, name), body);
		chmodSync(join(dir, name), 0o755);
	}
	const output = new Map<string, string>();
	const exits: { owner: number; id: string; exitCode: number }[] = [];
	const owners = new Map<string, number>();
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
		},
		killGraceMs: 2000,
		mcp: { command: process.execPath, args: ["/lokkit/out/main/mcp.js"], socket: join(dir, "run", "mcp.sock") },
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
	return { dir, sessions, output, exits, owners, waitFor };
}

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
	assert.deepEqual(result.session, { id, cli: "claude", mode: "discuss", version: "9.9.9", expectedVersion: "2.1.341" });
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
	assert.deepEqual(exits.map((e) => [e.owner, e.id]), [[1, id]]);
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
	assert.deepEqual(sessions.byToken(first), { id, project: PROJECT, cli: "claude", mode: "discuss" });
	assert.equal(sessions.byToken("0".repeat(64)), undefined);

	// Switch to Plan: the Discuss process's token ends with it; the Plan process gets a new one.
	sessions.write(1, id, "first message\r");
	assert.ok((await sessions.switchToPlan(1, id, 80, 24)).ok);
	await waitFor(id, /RESUME/);
	const configs = [...(output.get(id) ?? "").matchAll(/MCP (\{.*\})/g)].map((m) => JSON.parse(m[1]!));
	const second = configs.at(-1).mcpServers.lokkit.env.LOKKIT_TOKEN as string;
	assert.notEqual(second, first);
	assert.equal(sessions.byToken(first), undefined);
	assert.deepEqual(sessions.byToken(second), { id, project: PROJECT, cli: "claude", mode: "plan" });

	await sessions.close(1, id);
	assert.equal(sessions.byToken(second), undefined);
});

test("Codex gets the relay through -c, the token stays out of the CLI's own environment, and a server named lokkit is refused", async (t) => {
	const { dir, sessions, waitFor } = setup(t, { LOKKIT_MCP_TRACE: "1" });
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
	assert.deepEqual(sessions.byToken(token), { id, project: PROJECT, cli: "codex", mode: "plan" });
	await waitFor(id, /CLI-ENV-TOKEN none/);
	await sessions.close(1, id);
	assert.equal(sessions.byToken(token), undefined);
});

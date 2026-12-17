import { strict as assert } from "node:assert";
import { execFile, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { DriverSession } from "./claude.ts";
import { claudeOptions, codexLaunch, FIRST_MESSAGES, HOME_WHAT_NOW, PLANNER_FIRST_MESSAGES, WHAT_NOW_NOTICE, WHAT_NOW_NO_PLAN, type AgentInput, type ChatEvent, type Cli, type SessionInfo } from "./policy.ts";
import { commandsIn, cwdOrphans, killGroup, parseCommands, parseCwd, parseTree, readLoginPath, Sessions, type BuildTarget, type StartDriver, type ThreadInfo, type TreeProc } from "./sessions.ts";
import { MAX_CONVERSATION_BYTES, projectKey, Store } from "./store.ts";

// The agent processes are fake: a shell script that prints what it was started with and where, then
// waits on stdin. The drivers are fake too, but they run policy.ts's real option builders, so an
// input the real drivers would refuse fails here as well, and they start the script detached, as the
// real drivers start the agent, so close's process-group and tag handling runs for real.
const FAKE_AGENT = (version: string) => `#!/bin/sh
if [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi
case "$*" in *"mcp list --json"*) [ -f "$(dirname "$0")/slow" ] && sleep 1; exec cat "$(dirname "$0")/servers.json" ;; esac
# Sign-in (M7 task 12): signed in unless a "signedout" file is there; the login prints what real
# logins can, then signs in only if a "loginok" file is there.
case "$*" in
  "auth status"|"login status") [ -f "$(dirname "$0")/signedout" ] && exit 1; exit 0 ;;
  "auth login"|"login")
    echo "Opening your browser: https://auth.example/authorize?scope=id_token+organizations"
    echo "Logged in as someone@example.com"
    echo "Organization: Example Org"
    if read x; then echo "stdin had input"; else echo "stdin was empty"; fi
    printf '\\033[32mDone\\033[0m\\n'
    echo "ARGS $#" >&2
    [ -f "$(dirname "$0")/loginok" ] && rm -f "$(dirname "$0")/signedout"
    [ -f "$(dirname "$0")/loginfail" ] && exit 2
    exit 0 ;;
esac
echo "PID $$"
echo "CWD $(pwd)"
echo "TAG \${LOKKIT_SESSION:-none} CLI-ENV-TOKEN \${LOKKIT_TOKEN:-none}"
# A child that leaves the agent's process group and session, as a detached tool process does. It
# notes SIGHUP in a file and carries on, as a nohup'd process does.
if [ -f "$(dirname "$0")/detach" ]; then
  perl -MPOSIX -e '$|=1; my $d = $ARGV[0]; $SIG{HUP} = sub { open my $f, ">", "$d/hup"; close $f }; setsid(); print "DETACHED $$\\n"; sleep 1 while 1' "$(dirname "$0")" &
fi
# A detached child whose parent exits at once, so it's no longer below the agent (live check RF7).
# node, not perl: macOS hides the environment of Apple's own programs from ps.
if [ -f "$(dirname "$0")/orphan" ]; then
  "$NODE_BIN" -e 'const c = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" }); console.log("ORPHAN " + c.pid); c.unref()'
fi
exec cat
`;

const PROJECT = realpathSync(fileURLToPath(new URL("../../..", import.meta.url)));
const PROMPTS = { discuss: "DISCUSS-PROMPT", plan: "PLAN-PROMPT", combined: "COMBINED-PROMPT", build: "BUILD-PROMPT", code: "CODE-PROMPT", home: "HOME-PROMPT" };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** One agent process a fake driver started: what Sessions gave it, and what it was told since. */
interface Launch {
	cli: Cli;
	input: AgentInput;
	/** The relay token in its MCP configuration. */
	token: string;
	pid: number;
	sent: string[];
	/** Each setModel call. */
	models: [string, string | undefined][];
	/** The instructions each message carried, where it carried any. */
	instructed: string[];
	stops: number;
	answers: { id: string; answers: Record<string, string> }[];
	closed: boolean;
	done: boolean;
	/** Another process of the same session was still running when this one started. */
	overlapped: boolean;
	/** Sends an event as the agent would. */
	emit(event: ChatEvent): void;
	/** Ends the agent's process on its own, as a crash or the agent quitting does. */
	end(): void;
}

function setup(t: { after(fn: () => unknown): void }, envExtra: Record<string, string> = {}, { worktrees = true, mcpAllowlist, failStart }: { worktrees?: boolean; mcpAllowlist?: string[]; failStart?: boolean } = {}) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-sessions-")));
	writeFileSync(join(dir, "claude"), FAKE_AGENT("9.9.9 (Claude Code)"));
	writeFileSync(join(dir, "codex"), FAKE_AGENT("codex-cli 0.175.0"));
	for (const name of ["claude", "codex"]) chmodSync(join(dir, name), 0o755);
	writeFileSync(join(dir, "servers.json"), "[]");
	const data = join(dir, "data");
	mkdirSync(data);
	const output = new Map<string, string>();
	const events = new Map<string, ChatEvent[]>();
	const launches: Launch[] = [];
	const exits: { owner: number; id: string; exitCode: number | null }[] = [];
	const threads: { owner: number; project: string; thread: ThreadInfo }[] = [];
	const ended: { owner: number; project: string; build: string }[] = [];
	// Notify (ADR-0019): Build sessions whose process exited on its own.
	const stopped: { owner: number; project: string; build: string }[] = [];
	// Row 64: each buildStarted, with whether its thread (if a test named it in `watch`) was live at that moment.
	const started: { owner: number; project: string; build: string; live?: boolean }[] = [];
	const watch = new Map<string, string>();
	const inputs: string[] = [];
	// M8c: whether each proposal was already in the log when the window got it.
	const loggedFirst: boolean[] = [];
	// M9a: each session Lokkit opened for a window by itself: a planner from Home's handoff.
	const opened: { owner: number; session: SessionInfo }[] = [];
	// M9b: each planner event, as "<owner> <project> <kind>".
	const planner: string[] = [];
	const plannerThrows = { on: false };
	// Each conversation's log, in a real store in the test's folder.
	const store = new Store(join(dir, "store"));
	// What each driver's history() returns, and the sessions it was asked for.
	const history: { events: ChatEvent[]; fail: boolean; asked: string[] } = { events: [{ type: "user", id: "earlier", text: "an earlier message" }], fail: false, asked: [] };

	const fake = (cli: Cli): StartDriver => (input, onEvent) => {
		if (failStart) throw new Error("the agent didn't start");
		// The real drivers build their options first, and refuse what policy.ts refuses.
		const env = cli === "claude" ? claudeOptions(input).options.env as Record<string, string> : codexLaunch(input).env;
		const id = input.session;
		const child = spawn(input.bin, [], { cwd: input.cwd, env, detached: true, stdio: ["pipe", "pipe", "ignore"] });
		child.stdout.on("data", (chunk: Buffer) => output.set(id, (output.get(id) ?? "") + chunk.toString()));
		let exitCode: number | null = null;
		const exited = new Promise<void>((resolve) => {
			child.on("exit", (code) => {
				exitCode = code;
				launch.done = true;
				resolve();
			});
			child.on("error", () => resolve());
		});
		const launch: Launch = {
			cli, input, token: input.mcp.env.LOKKIT_TOKEN!, pid: child.pid!, sent: [], models: [], instructed: [], stops: 0, answers: [], closed: false, done: false,
			overlapped: launches.some((l) => l.input.session === id && !l.done),
			emit: onEvent,
			end: () => child.stdin.end(),
		};
		launches.push(launch);
		// As the real drivers do: the conversation's id, then idle. A new Codex thread gets its id here.
		onEvent({ type: "conversation", id: input.conversation ?? randomUUID() });
		onEvent({ type: "status", status: "idle" });
		let handoff = input.handoff;
		const driver: DriverSession = {
			pid: child.pid,
			get exitCode() {
				return exitCode;
			},
			send(text, instructions) {
				// As the real drivers do: the handoff goes before the first message only (M8b).
				launch.sent.push(handoff === undefined ? text : `${handoff}\n\n${text}`);
				handoff = undefined;
				if (instructions !== undefined) launch.instructed.push(instructions);
				// As the real drivers do: a per-launch prefix on the ids it numbers itself.
				onEvent({ type: "user", id: `L${launches.indexOf(launch)}-user-${launch.sent.length}`, text });
			},
			async stop() {
				launch.stops += 1;
			},
			answer(question, answers) {
				launch.answers.push({ id: question, answers });
				return question === "ask-1";
			},
			async setModel(model, effort) {
				launch.models.push([model, effort]);
			},
			async history() {
				history.asked.push(id);
				if (history.fail) throw new Error("no history");
				return history.events;
			},
			async close() {
				launch.closed = true;
				child.stdin.end();
				await exited;
			},
			exited,
		};
		return driver;
	};

	const sessions = new Sessions({
		prompts: PROMPTS,
		// Empty config folders, so the user's own settings and rules never decide a test.
		env: {
			PATH: "/usr/bin:/bin", HOME: process.env.HOME, CLAUDE_CONFIG_DIR: join(dir, "claude-config"), CODEX_HOME: join(dir, "codex-home"),
			LOKKIT_CLAUDE_BIN: join(dir, "claude"), LOKKIT_CODEX_BIN: join(dir, "codex"), NODE_BIN: process.execPath, ...envExtra,
		},
		events: {
			event: (_owner, id, event) => {
				if (event.type === "proposal") loggedFirst.push(store.readConversation(PROJECT, id).some((e) => e.type === "proposal" && e.id === event.id));
				events.set(id, [...(events.get(id) ?? []), event]);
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
			opened: (owner, session) => opened.push({ owner, session }),
			planner: (owner, project, kind) => {
				if (plannerThrows.on) throw new Error("boom");
				planner.push(`${owner} ${project} ${kind}`);
			},
		},
		log: store,
		saveModels: (cli, models) => store.setModels(cli, models),
		savedModels: () => ({ claude: store.models().claude?.list, codex: store.models().codex?.list }),
		killGraceMs: 2000,
		mcp: { command: process.execPath, args: ["/lokkit/out/main/mcp.js"], socket: join(dir, "run", "mcp.sock") },
		dataDir: data,
		pluginDir: join(dir, "plugin"),
		// No skills, so the drivers see the mode prompts exactly; policy.test.ts covers the skill index.
		skills: [],
		// The fixture is in a temp folder, which a real Build worktree may not be.
		...(worktrees ? { worktrees: { root: join(dir, "worktrees"), temps: [] } } : {}),
		...(mcpAllowlist ? { mcpAllowlist: () => mcpAllowlist } : {}),
		drivers: { claude: fake("claude"), codex: fake("codex") },
	});
	t.after(async () => {
		await sessions.closeAll();
		rmSync(dir, { recursive: true, force: true });
	});
	const waitFor = async (id: string, pattern: RegExp): Promise<RegExpMatchArray> => {
		for (const deadline = Date.now() + 10_000; Date.now() < deadline;) {
			const match = (output.get(id) ?? "").match(pattern);
			if (match) return match;
			await pause(20);
		}
		assert.fail(`no ${pattern} in output of ${id}: ${JSON.stringify(output.get(id))}`);
	};
	/** The latest launch of a session. */
	const last = (id: string): Launch => {
		const found = launches.filter((l) => l.input.session === id).at(-1);
		assert.ok(found, `no launch of ${id}`);
		return found;
	};
	return { dir, data, sessions, output, events, launches, last, exits, threads, waitFor, ended, stopped, started, watch, inputs, store, history, loggedFirst, opened, planner, plannerThrows };
}

/** A Build of this project with an empty folder where Lokkit would have made its worktree. */
function target(dir: string, cli: Cli = "claude", extra: Partial<BuildTarget> = {}): BuildTarget {
	const id = `b-${randomBytes(6).toString("hex")}`;
	const worktree = join(dir, "worktrees", projectKey(PROJECT), id);
	mkdirSync(worktree, { recursive: true });
	return { id, thread: randomUUID(), cli, worktree, otherWorktrees: [], createdAt: "2026-12-11T00:00:00.000Z", ...extra };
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
const until = async (check: () => boolean, what = "timed out") => {
	for (const deadline = Date.now() + 10_000; Date.now() < deadline;) {
		if (check()) return;
		await pause(20);
	}
	assert.fail(what);
};

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

// ── Discuss and Plan ──

test("a Claude Discuss session: its driver gets the checked input, its events reach its window, and close leaves no process", async (t) => {
	const { dir, data, sessions, events, last, exits, waitFor, store } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	assert.equal(result.session.version, "9.9.9");
	const launch = last(id);
	const { input } = launch;
	assert.deepEqual([input.mode, input.form, input.cwd, input.prompt, input.session, input.dataDir, input.pluginDir], ["discuss", "start", PROJECT, "COMBINED-PROMPT", id, data, join(dir, "plugin")]);
	assert.match(input.conversation!, UUID_RE);
	// The driver's first events, sent while start was still running, reached the window.
	assert.deepEqual(events.get(id), [{ type: "conversation", id: input.conversation }, { type: "status", status: "idle" }]);
	const pid = Number((await waitFor(id, /PID (\d+)/))[1]);
	assert.equal((await waitFor(id, /CWD (.+)\n/))[1], PROJECT);
	// The session tag is set; the relay's token stays out of the agent's own environment.
	assert.equal((await waitFor(id, /TAG (\S+)/))[1], id);
	await waitFor(id, /CLI-ENV-TOKEN none/);

	assert.equal(sessions.send(1, id, "hello"), true);
	assert.deepEqual(launch.sent, ["hello"]);
	assert.equal(sessions.send(2, id, "from another window"), false);
	assert.deepEqual(launch.sent, ["hello"]);

	assert.equal(await sessions.close(1, id), true);
	assert.deepEqual([alive(pid), launch.closed, sessions.size, sessions.live(id)], [false, true, 0, false]);
	assert.deepEqual(exits, [], "a closed session's exit isn't sent: the window closed it");
	// Its late events go nowhere, and aren't logged: a resume may already own its id.
	const before = events.get(id)!.length;
	const logged = store.readConversation(PROJECT, id).length;
	launch.emit({ type: "notice", id: "late", level: "info", text: "late" });
	assert.equal(events.get(id)!.length, before);
	assert.equal(store.readConversation(PROJECT, id).length, logged);
	assert.equal(await sessions.close(1, id), false);
});

test("send, stop, answer and history reach only the owner window's running session", async (t) => {
	const { sessions, last } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const launch = last(id);
	assert.equal(launch.input.prompt, "PLAN-PROMPT");

	assert.equal(sessions.stop(1, id), true);
	assert.equal(sessions.stop(2, id), false);
	assert.equal(launch.stops, 1);
	assert.equal(sessions.answer(1, id, "ask-1", { "Which?": "A" }), true);
	assert.equal(sessions.answer(1, id, "ask-9", { "Which?": "A" }), false, "the driver has no such question");
	assert.equal(sessions.answer(2, id, "ask-1", { "Which?": "A" }), false);
	assert.deepEqual(launch.answers, [{ id: "ask-1", answers: { "Which?": "A" } }, { id: "ask-9", answers: { "Which?": "A" } }]);
	// History is the session's own log: a new session's is empty until something is said.
	assert.deepEqual(await sessions.history(1, id), []);
	assert.equal(sessions.send(1, id, "hello"), true);
	assert.deepEqual(await sessions.history(1, id), [{ type: "user", id: "L0-user-1", text: "hello" }]);
	assert.equal(await sessions.history(2, id), null);

	launch.end();
	await until(() => !sessions.live(id));
	assert.deepEqual([sessions.send(1, id, "x"), sessions.stop(1, id), sessions.answer(1, id, "ask-1", {}), await sessions.history(1, id)], [false, false, false, null]);
});

test("a session that ends on its own is sent once, with its exit code, and saved if it had a message", async (t) => {
	const { sessions, last, exits, threads } = setup(t);
	const quiet = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(quiet.ok);
	last(quiet.session.id).end();
	await until(() => exits.length === 1);
	assert.deepEqual(exits, [{ owner: 1, id: quiet.session.id, exitCode: 0 }]);
	assert.equal(threads.length, 0, "nothing to resume: no message was sent");

	const talked = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" });
	assert.ok(talked.ok);
	const { id } = talked.session;
	assert.equal(sessions.send(1, id, "first"), true);
	assert.equal(sessions.send(1, id, "second"), true);
	assert.equal(threads.length, 1, "saved at the first message only");
	const { lastActiveAt, ...saved } = threads[0]!.thread;
	assert.deepEqual(saved, { id, cli: "claude", mode: "plan", createdAt: saved.createdAt, claudeSessionId: last(id).input.conversation });
	assert.ok(lastActiveAt >= saved.createdAt);
	last(id).end();
	await until(() => exits.length === 2);
	assert.equal(threads.length, 2, "saved again at exit");
	assert.equal(threads[1]!.thread.claudeSessionId, saved.claudeSessionId);
});

test("Switch to Plan, for both agents: a fixed message into the running session, no restart; refused before the first message and after the switch", async (t) => {
	const { sessions, launches, last, threads } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(result.ok);
	const { id } = result.session;
	assert.equal(last(id).input.prompt, "COMBINED-PROMPT", "Plan's rules are there from the start");
	assert.deepEqual(await sessions.switchToPlan(1, id), { ok: false, error: "Send your first message, then switch to Plan.", running: true });
	assert.deepEqual(await sessions.switchToPlan(2, id), { ok: false, error: "That session isn't open in this window." });
	sessions.send(1, id, "hello");
	const switched = await sessions.switchToPlan(1, id);
	assert.ok(switched.ok, JSON.stringify(switched));
	assert.equal(switched.session.mode, "plan");
	assert.equal(launches.length, 1, "no restart");
	assert.deepEqual(last(id).sent, ["hello", PLANNER_FIRST_MESSAGES.switched]);
	assert.deepEqual(last(id).instructed, ["PLAN-PROMPT"], "the switch carries Plan's prompt (MF-M7-2)");
	assert.deepEqual([threads.at(-1)!.thread.mode, threads.at(-1)!.thread.claudeSessionId], ["plan", last(id).input.conversation]);
	assert.deepEqual(await sessions.switchToPlan(1, id), { ok: false, error: "Only a Discuss session can switch to Plan.", running: true });
	// The relay acts for the session as Plan from now on.
	assert.equal(sessions.byToken(last(id).token)!.mode, "plan");

	const codex = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss" });
	assert.ok(codex.ok);
	const other = codex.session.id;
	assert.equal(last(other).input.prompt, "COMBINED-PROMPT");
	assert.deepEqual(await sessions.switchToPlan(1, other), { ok: false, error: "Send your first message, then switch to Plan.", running: true });
	sessions.send(1, other, "hello");
	const codexSwitched = await sessions.switchToPlan(1, other);
	assert.ok(codexSwitched.ok && codexSwitched.session.mode === "plan", JSON.stringify(codexSwitched));
	assert.equal(launches.length, 2, "no restart");
	assert.deepEqual(last(other).sent, ["hello", PLANNER_FIRST_MESSAGES.switched]);
	assert.deepEqual(last(other).instructed, ["PLAN-PROMPT"]);
	const saved = threads.at(-1)!.thread;
	assert.deepEqual([saved.id, saved.mode, saved.codexThreadId], [other, "plan", saved.codexThreadId]);
	assert.match(saved.codexThreadId!, UUID_RE);
	assert.deepEqual(await sessions.switchToPlan(1, other), { ok: false, error: "Only a Discuss session can switch to Plan.", running: true });
	// A Plan session can't switch.
	const plan = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan" });
	assert.ok(plan.ok);
	sessions.send(1, plan.session.id, "hello");
	assert.deepEqual(await sessions.switchToPlan(1, plan.session.id), { ok: false, error: "Only a Discuss session can switch to Plan.", running: true });
});

test("Codex: listed MCP servers are passed to its driver, its thread id is saved, and Resume continues that thread", async (t) => {
	const { dir, sessions, last, launches, threads } = setup(t);
	rmSync(join(dir, "servers.json"));
	const missing = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss" });
	assert.deepEqual(missing, { ok: false, error: "`codex mcp list --json` failed, so Lokkit can't turn off your Codex MCP servers. Not launching." });
	writeFileSync(join(dir, "servers.json"), '[{"name":"bad.name"}]');
	const bad = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss" });
	assert.ok(!bad.ok && /unsupported name; not launching/.test(bad.error), JSON.stringify(bad));
	writeFileSync(join(dir, "servers.json"), '[{"name":"lokkit"}]');
	const clash = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan" });
	assert.ok(!clash.ok && /already has an MCP server named "lokkit"/.test(clash.error), JSON.stringify(clash));
	assert.deepEqual([sessions.size, launches.length], [0, 0], "nothing launched");

	writeFileSync(join(dir, "servers.json"), '[{"name":"github","env":{"TOKEN":"x"}},{"name":"docs"}]');
	const result = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss" });
	assert.ok(result.ok, JSON.stringify(result));
	assert.equal(result.session.version, "0.175.0");
	const { id } = result.session;
	const first = last(id);
	assert.deepEqual([first.input.form, first.input.conversation, first.input.codexServers, first.input.codexAllowed], ["start", undefined, ["github", "docs"], []]);
	assert.equal(sessions.send(1, id, "hello"), true);
	const saved = threads.at(-1)!.thread;
	assert.match(saved.codexThreadId!, UUID_RE);
	assert.equal(saved.claudeSessionId, undefined);

	assert.deepEqual(await sessions.resume(1, PROJECT, saved), { ok: false, error: "That thread is already open." });
	await sessions.close(1, id);
	const resumed = await sessions.resume(1, PROJECT, saved);
	assert.ok(resumed.ok, JSON.stringify(resumed));
	assert.deepEqual([resumed.session.id, resumed.session.mode], [id, "discuss"]);
	assert.deepEqual([last(id).input.form, last(id).input.conversation], ["resume", saved.codexThreadId]);
	assert.equal(last(id).overlapped, false);
	const unknown = await sessions.resume(1, PROJECT, { ...saved, id: randomUUID(), codexThreadId: undefined });
	assert.deepEqual(unknown, { ok: false, error: "Lokkit didn't learn this thread's Codex id, so it can't resume." });
});

test("resume continues a saved Claude thread with its ids, and right after close it waits for the old process", async (t) => {
	const { sessions, last, threads, events } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" });
	assert.ok(result.ok);
	const { id } = result.session;
	sessions.send(1, id, "hello");
	const saved = threads.at(-1)!.thread;
	const old = last(id);
	// Not awaited: the resume must wait for the old process itself.
	const closing = sessions.close(1, id);
	const resumed = await sessions.resume(1, PROJECT, saved);
	await closing;
	assert.ok(resumed.ok, JSON.stringify(resumed));
	assert.deepEqual([resumed.session.id, resumed.session.mode], [id, "plan"]);
	const next = last(id);
	assert.notEqual(next, old);
	assert.deepEqual([next.input.form, next.input.conversation, next.overlapped], ["resume", saved.claudeSessionId, false]);
	assert.equal(alive(old.pid), false);
	// The old process's late events don't reach the resumed thread.
	const count = events.get(id)!.length;
	old.emit({ type: "notice", id: "late", level: "info", text: "late" });
	assert.equal(events.get(id)!.length, count);
	// The resumed thread is saved at exit, though it sent nothing new.
	await sessions.close(1, id);
	assert.equal(threads.at(-1)!.thread.claudeSessionId, saved.claudeSessionId);
	assert.ok(threads.length >= 2);
	// Nothing saved to continue, or not a thread Lokkit can resume.
	assert.deepEqual(await sessions.resume(1, PROJECT, { ...saved, id: randomUUID(), claudeSessionId: undefined }), { ok: false, error: "Lokkit didn't save this thread's Claude Code conversation, so it can't resume." });
	assert.deepEqual(await sessions.resume(1, PROJECT, { ...saved, id: "../x" }), { ok: false, error: "Lokkit can't resume that thread." });
});

test("row 43: allowlisted servers reach the drivers as the user defined them; the rest stay off", async (t) => {
	const { dir, sessions, last } = setup(t, {}, { mcpAllowlist: ["github", "missing"] });
	mkdirSync(join(dir, "run"), { mode: 0o700 });
	mkdirSync(join(dir, "claude-config"));
	const github = { command: "/usr/local/bin/gh-mcp", env: { TOKEN: "ENV-SECRET" } };
	writeFileSync(join(dir, "claude-config", ".claude.json"), JSON.stringify({ mcpServers: { github, other: { command: "/x" } } }));
	const claude = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(claude.ok, JSON.stringify(claude));
	assert.deepEqual(last(claude.session.id).input.claudeServers, { github }, "only the allowlisted names Claude defines");

	const servers = [{ name: "github", transport: { type: "stdio", command: "/opt/gh-mcp" } }, { name: "docs", transport: { type: "stdio", command: "/opt/docs" } }];
	writeFileSync(join(dir, "servers.json"), JSON.stringify(servers));
	const codex = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss" });
	assert.ok(codex.ok, JSON.stringify(codex));
	const { input } = last(codex.session.id);
	assert.deepEqual([input.codexServers, input.codexAllowed], [["github", "docs"], ["github"]]);
	const params = JSON.stringify(codexLaunch(input).params);
	assert.ok(params.includes('"github":{"default_tools_approval_mode":"approve"}') && params.includes('"docs":{"enabled":false}'), params);
});

test("a missing CLI, a temp project or a driver that fails to start fails with a message and leaves nothing running", async (t) => {
	const { sessions, launches } = setup(t, { LOKKIT_CLAUDE_BIN: "/no/such/claude" });
	const missing = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.deepEqual(missing, { ok: false, error: "LOKKIT_CLAUDE_BIN points to /no/such/claude, which isn't an executable file." });
	const temp = await sessions.start(1, realpathSync(tmpdir()), { cli: "codex", mode: "discuss" });
	assert.ok(!temp.ok && /temporary folder/.test(temp.error), JSON.stringify(temp));
	assert.deepEqual([sessions.size, launches.length], [0, 0]);

	const failing = setup(t, {}, { failStart: true });
	assert.deepEqual(await failing.sessions.start(1, PROJECT, { cli: "codex", mode: "plan" }), { ok: false, error: "the agent didn't start" });
	assert.equal(failing.sessions.size, 0);
	// A window can't start a Build through start, nor resume one through resume (invariant 1).
	const viaStart = await failing.sessions.start(1, PROJECT, { cli: "claude", mode: "build" as never });
	assert.ok(!viaStart.ok && /Discuss, Plan, Code and Home only/.test(viaStart.error), JSON.stringify(viaStart));
	const viaResume = await failing.sessions.resume(1, PROJECT, { id: randomUUID(), cli: "claude", mode: "build", createdAt: "", lastActiveAt: "", claudeSessionId: randomUUID() });
	assert.ok(!viaResume.ok && /Discuss, Plan, Code and Home only/.test(viaResume.error), JSON.stringify(viaResume));
});

test("M7 task 14: the user's sandbox settings and Codex rules no longer refuse a launch (full access, ADR-0022)", async (t) => {
	const { dir, sessions, launches } = setup(t);
	mkdirSync(join(dir, "claude-config"));
	writeFileSync(join(dir, "claude-config", "settings.json"), JSON.stringify({ sandbox: { excludedCommands: ["touch"] } }));
	const rules = join(dir, "codex-home", "rules");
	mkdirSync(rules, { recursive: true });
	writeFileSync(join(rules, "default.rules"), 'prefix_rule(pattern=["touch"])\n');
	assert.equal((await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" })).ok, true);
	assert.equal((await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss" })).ok, true);
	assert.equal(launches.length, 2);
});

test("a start in flight when its window reloads is refused and launches nothing", async (t) => {
	const { dir, sessions, launches } = setup(t);
	writeFileSync(join(dir, "slow"), "");
	const starting = sessions.start(1, PROJECT, { cli: "codex", mode: "discuss" });
	await pause(300);
	await sessions.closeOwner(1, { final: false });
	assert.deepEqual(await starting, { ok: false, error: "The window was reloaded." });
	assert.deepEqual([sessions.size, launches.length], [0, 0]);
	// The reloaded page can start sessions again.
	rmSync(join(dir, "slow"));
	assert.equal((await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss" })).ok, true);
});

test("invariant 1: each agent process gets its own relay token, found by byToken until that process exits", async (t) => {
	const { dir, sessions, last } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const relay = last(id).input.mcp;
	assert.equal(relay.command, process.execPath);
	assert.deepEqual(relay.args, ["/lokkit/out/main/mcp.js"]);
	assert.deepEqual(Object.keys(relay.env).sort(), ["ELECTRON_RUN_AS_NODE", "LOKKIT_SOCKET", "LOKKIT_TOKEN"]);
	assert.equal(relay.env.ELECTRON_RUN_AS_NODE, "1");
	assert.equal(relay.env.LOKKIT_SOCKET, join(dir, "run", "mcp.sock"));
	const first = last(id).token;
	assert.match(first, /^[0-9a-f]{64}$/);
	assert.deepEqual(sessions.byToken(first), { id, project: PROJECT, cli: "claude", mode: "discuss", cwd: PROJECT });
	assert.equal(sessions.byToken("0".repeat(64)), undefined);

	// A resumed thread's new process gets a new token; the old one ended with its process.
	sessions.send(1, id, "hello");
	await sessions.close(1, id);
	assert.equal(sessions.byToken(first), undefined);
	const resumed = await sessions.resume(1, PROJECT, { id, cli: "claude", mode: "discuss", createdAt: "", lastActiveAt: "", claudeSessionId: last(id).input.conversation });
	assert.ok(resumed.ok, JSON.stringify(resumed));
	const second = last(id).token;
	assert.notEqual(second, first);
	assert.equal(sessions.byToken(second)!.id, id);
	last(id).end();
	await until(() => !sessions.live(id));
	assert.equal(sessions.byToken(second), undefined, "gone when the process exits on its own too");
});

// ── Ending a session's processes ──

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
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(result.ok);
	const { id } = result.session;
	const pid = Number((await waitFor(id, /PID (\d+)/))[1]);
	const detached = Number((await waitFor(id, /DETACHED (\d+)/))[1]);
	// A failed assertion below must not leave it running (MF-M7-7: one ran from 2026-12-10 to 12-14).
	t.after(() => { if (alive(detached)) process.kill(detached, "SIGKILL"); });
	assert.equal(alive(detached), true);
	await sessions.close(1, id);
	assert.equal(alive(pid), false);
	await until(() => !alive(detached), "the detached child is still running");
	assert.ok(existsSync(join(dir, "hup")), "it was sent SIGHUP before SIGKILL");
});

test("closing a session ends its tagged processes, even one that lost its parent", async (t) => {
	const { dir, sessions, waitFor } = setup(t);
	writeFileSync(join(dir, "orphan"), "");
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(result.ok);
	const { id } = result.session;
	const orphan = Number((await waitFor(id, /ORPHAN (\d+)/))[1]);
	t.after(() => { if (alive(orphan)) process.kill(orphan, "SIGKILL"); });
	for (const deadline = Date.now() + 2000; await parentOf(orphan) !== 1 && Date.now() < deadline;) await pause(20);
	assert.equal(await parentOf(orphan), 1, "the test process really is an orphan");
	await sessions.close(1, id);
	await until(() => !alive(orphan), "the orphan is still running");
});

test("closing a session spares processes that only mention its tag", async (t) => {
	const { sessions } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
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
	for (const owner of [1, 1, 2]) {
		const result = await sessions.start(owner, PROJECT, { cli: "claude", mode: "discuss" });
		assert.ok(result.ok);
		pids.push(Number((await waitFor(result.session.id, /PID (\d+)/))[1]));
	}
	await sessions.closeOwner(1, { final: true });
	assert.deepEqual(pids.map(alive), [false, false, true]);
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" }), { ok: false, error: "The window was closed." });

	await sessions.closeAll();
	assert.deepEqual(pids.map(alive), [false, false, false]);
	assert.equal(sessions.size, 0);
	assert.deepEqual(await sessions.start(3, PROJECT, { cli: "claude", mode: "discuss" }), { ok: false, error: "The window was closed." });
});

test("a session that ignores SIGHUP is killed after the grace period", async (t) => {
	const { dir, sessions, waitFor } = setup(t);
	writeFileSync(join(dir, "claude"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2.1.346; exit 0; fi\ntrap '' HUP\necho "PID $$"\nwhile :; do sleep 1; done\n`);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(result.ok);
	const pid = Number((await waitFor(result.session.id, /PID (\d+)/))[1]);
	const started = Date.now();
	assert.equal(await sessions.close(1, result.session.id), true);
	assert.equal(alive(pid), false);
	assert.ok(Date.now() - started >= 1500, "waited for the grace period before SIGKILL");
});

// ── Builds ──

test("a Build runs in its worktree with the Build prompt and its first message, and is saved as its Build's thread", async (t) => {
	const { dir, sessions, last, threads, inputs, waitFor } = setup(t);
	const other = target(dir);
	const build = target(dir, "claude", { otherWorktrees: [other.worktree] });
	const started = await sessions.startBuild(1, PROJECT, build, "start");
	assert.deepEqual(started, { ok: true, session: { id: build.thread, cli: "claude", mode: "build", version: "9.9.9", expectedVersion: started.ok ? started.session.expectedVersion : "" } });
	const id = build.thread;
	const launch = last(id);
	assert.deepEqual([launch.input.mode, launch.input.form, launch.input.cwd, launch.input.prompt], ["build", "start", build.worktree, "BUILD-PROMPT"]);
	assert.equal((await waitFor(id, /CWD (.+)\n/))[1], build.worktree);
	assert.deepEqual(launch.sent, [FIRST_MESSAGES.start]);
	// The first message is the conversation's first: saved, as its Build's thread.
	assert.equal(threads.length, 1);
	const { lastActiveAt: _, ...saved } = threads[0]!.thread;
	assert.deepEqual(saved, { id, cli: "claude", mode: "build", build: build.id, createdAt: build.createdAt, claudeSessionId: launch.input.conversation });
	assert.deepEqual(sessions.byToken(launch.token), { id, project: PROJECT, cli: "claude", mode: "build", cwd: build.worktree, build: build.id });
	// The user's message tells the app, to clear a needs-user marker.
	assert.equal(sessions.send(1, id, "yes"), true);
	assert.deepEqual(inputs, [build.id]);
	assert.equal(threads.length, 1, "saved once");

	// One session per Build (invariant 5).
	for (const again of [build, { ...build, thread: randomUUID() }]) {
		assert.deepEqual(await sessions.resumeBuild(2, PROJECT, again, "resume"), { ok: false, error: "That Build's session is already open." });
	}
	for (const bad of [{ id: "b-1" }, { id: "../x" }, { thread: "x" }, { cli: "gemini" as never }, { worktree: 5 as never }, { otherWorktrees: "x" as never }]) {
		assert.deepEqual(await sessions.startBuild(1, PROJECT, { ...target(dir), ...bad }, "start"), { ok: false, error: "Lokkit can't open that Build." });
	}
	assert.deepEqual(await sessions.startBuild(1, PROJECT, target(dir), "merge" as never), { ok: false, error: "Lokkit can't open that Build." });
	assert.equal(sessions.size, 1);

	// Codex: the same folder and message, in a new thread.
	const codex = target(dir, "codex");
	assert.ok((await sessions.startBuild(1, PROJECT, codex, "start")).ok);
	const codexLaunched = last(codex.thread);
	assert.deepEqual([codexLaunched.input.cwd, codexLaunched.input.form, codexLaunched.input.conversation, codexLaunched.sent], [codex.worktree, "start", undefined, [FIRST_MESSAGES.start]]);
});

test("a refused preflight launches nothing", async (t) => {
	const { dir, sessions, launches, threads, ended } = setup(t);
	const refused = async (build: BuildTarget, error: RegExp, project = PROJECT) => {
		for (const open of [() => sessions.startBuild(1, project, build, "start"), () => sessions.resumeBuild(1, project, { ...build, claudeSessionId: randomUUID(), codexThreadId: randomUUID() }, "resume"),
			() => sessions.requestChanges(1, project, build)]) {
			const result = await open();
			assert.ok(!result.ok && error.test(result.error), JSON.stringify(result));
		}
		assert.deepEqual([sessions.size, launches.length, threads.length, ended.length], [0, 0, 0, 0], "nothing started");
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

	// A Codex whose servers can't be listed.
	rmSync(join(dir, "servers.json"));
	await refused(target(dir, "codex"), /codex mcp list --json` failed/);

	// Without a worktrees folder to check against, no Build starts.
	const bare = setup(t, {}, { worktrees: false });
	const none = await bare.sessions.startBuild(1, PROJECT, target(bare.dir), "start");
	assert.ok(!none.ok && /no worktrees folder/.test(none.error), JSON.stringify(none));
	assert.deepEqual([bare.sessions.size, bare.launches.length], [0, 0]);
});

test("M7 task 14: settings in a Build's worktree no longer refuse it; only its folder is checked", async (t) => {
	const { dir, sessions, launches } = setup(t);
	const build = target(dir);
	mkdirSync(join(build.worktree, ".claude"), { recursive: true });
	writeFileSync(join(build.worktree, ".claude", "settings.json"), "{ not json");
	mkdirSync(join(build.worktree, ".codex", "rules"), { recursive: true });
	writeFileSync(join(build.worktree, ".codex", "rules", "x.rules"), 'prefix_rule(pattern=["touch"])\n');
	const started = await sessions.startBuild(1, PROJECT, build, "start");
	assert.ok(started.ok, JSON.stringify(started));
	assert.equal(launches.length, 1);
});

test("request changes: a running Build gets the fixed message with no restart; a paused one opens with it", async (t) => {
	const { dir, sessions, last, launches, ended, exits, started } = setup(t);
	const build = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
	const id = build.thread;
	const changed = await sessions.requestChanges(1, PROJECT, build);
	assert.ok(changed.ok && changed.session.id === id && changed.session.mode === "build", JSON.stringify(changed));
	assert.equal(launches.length, 1, "no restart");
	assert.deepEqual(last(id).sent, [FIRST_MESSAGES.start, FIRST_MESSAGES.changes]);
	assert.equal(FIRST_MESSAGES.changes, "The user asked for changes. Call Lokkit's get_build tool to read them.");
	assert.deepEqual([ended, exits, started.length], [[], [], 1], "the Build never looked paused");

	// Another window, or another Build's target with this thread, is refused, and the Build runs on.
	const elsewhere = await sessions.requestChanges(2, PROJECT, build);
	assert.ok(!elsewhere.ok && elsewhere.running === true && /open in another window/.test(elsewhere.error), JSON.stringify(elsewhere));
	const mismatched = await sessions.requestChanges(1, PROJECT, { ...target(dir), thread: id });
	assert.ok(!mismatched.ok && mismatched.running === true && /isn't this Build's/.test(mismatched.error), JSON.stringify(mismatched));
	assert.equal(sessions.live(id), true);

	// With no session running, it opens the Build, continuing its conversation, with the same message.
	const conversation = randomUUID();
	const paused = target(dir, "claude", { claudeSessionId: conversation });
	assert.ok((await sessions.requestChanges(1, PROJECT, paused)).ok);
	const opened = last(paused.thread);
	assert.deepEqual([opened.input.form, opened.input.conversation, opened.sent], ["resume", conversation, [FIRST_MESSAGES.changes]]);
});

test("resumeBuild continues a saved conversation, or starts a new one in the same worktree", async (t) => {
	const { dir, sessions, last, threads } = setup(t);
	// Claude with a saved conversation continues it, with the kick's message.
	const saved = randomUUID();
	const build = target(dir, "claude", { claudeSessionId: saved });
	const resumed = await sessions.resumeBuild(1, PROJECT, build, "resume");
	assert.ok(resumed.ok && resumed.session.mode === "build", JSON.stringify(resumed));
	assert.deepEqual([last(build.thread).input.form, last(build.thread).input.conversation, last(build.thread).input.cwd, last(build.thread).sent], ["resume", saved, build.worktree, [FIRST_MESSAGES.resume]]);
	await sessions.close(1, build.thread);
	assert.equal(threads.at(-1)!.thread.claudeSessionId, saved, "a resumed thread is saved again at exit");

	// None saved: a new conversation; startBuild never continues one, even a saved one.
	const fresh = target(dir);
	assert.ok((await sessions.resumeBuild(1, PROJECT, fresh, "resume")).ok);
	assert.equal(last(fresh.thread).input.form, "start");
	assert.match(last(fresh.thread).input.conversation!, UUID_RE);
	await sessions.close(1, fresh.thread);
	assert.ok((await sessions.startBuild(1, PROJECT, { ...fresh, claudeSessionId: saved }, "start")).ok);
	assert.notEqual(last(fresh.thread).input.conversation, saved);
	await sessions.close(1, fresh.thread);

	// Codex with a thread id resumes it; Dismiss proposal uses its own message (MF6).
	const codexId = randomUUID();
	const codex = target(dir, "codex", { codexThreadId: codexId });
	for (const kick of ["changes", "dismissed"] as const) {
		assert.ok((await sessions.resumeBuild(1, PROJECT, codex, kick)).ok);
		assert.deepEqual([last(codex.thread).input.form, last(codex.thread).input.conversation, last(codex.thread).sent], ["resume", codexId, [FIRST_MESSAGES[kick]]]);
		await sessions.close(1, codex.thread);
		assert.equal(threads.at(-1)!.thread.codexThreadId, codexId);
	}
	// Codex without one starts fresh, and the id its driver names is saved; a Claude id doesn't count for Codex.
	const unknown = target(dir, "codex", { claudeSessionId: saved });
	assert.ok((await sessions.resumeBuild(1, PROJECT, unknown, "resume")).ok);
	assert.deepEqual([last(unknown.thread).input.form, last(unknown.thread).input.conversation], ["start", undefined]);
	const named = threads.at(-1)!.thread;
	assert.deepEqual([named.id, named.mode, named.build], [unknown.thread, "build", unknown.id]);
	assert.match(named.codexThreadId!, UUID_RE);
});

test("a Build session's tagged daemon ends on close, and the app hears that the Build is paused", async (t) => {
	const { dir, sessions, waitFor, ended, exits, last } = setup(t);
	const exited = () => exits.map((e) => e.id);
	writeFileSync(join(dir, "orphan"), "");
	const build = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
	const orphan = Number((await waitFor(build.thread, /ORPHAN (\d+)/))[1]);
	t.after(() => { if (alive(orphan)) process.kill(orphan, "SIGKILL"); });
	for (const deadline = Date.now() + 2000; await parentOf(orphan) !== 1 && Date.now() < deadline;) await pause(20);
	assert.equal(await parentOf(orphan), 1, "the test process really is an orphan");
	assert.equal(sessions.live(build.thread), true);
	await sessions.close(1, build.thread);
	assert.equal(sessions.live(build.thread), false, "the Build shows as paused");
	await until(() => !alive(orphan), "the orphan is still running");
	assert.deepEqual(ended, [{ owner: 1, project: PROJECT, build: build.id }], "sent for a closed session too");
	assert.deepEqual(exited(), [], "a closed session's exit isn't forwarded");
	rmSync(join(dir, "orphan"));

	// endBuild ends a Build's session from any window and returns once its process is gone: before a merge or a discard.
	const other = target(dir);
	assert.ok((await sessions.startBuild(2, PROJECT, other, "start")).ok);
	const pid = last(other.thread).pid;
	await sessions.endBuild(other.thread);
	assert.deepEqual([alive(pid), sessions.size], [false, 0]);
	assert.deepEqual(ended.at(-1), { owner: 2, project: PROJECT, build: other.id });
	await sessions.endBuild(other.thread);
	// It ends Builds only: a Discuss session carries on.
	const discuss = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(discuss.ok);
	await sessions.endBuild(discuss.session.id);
	assert.equal(sessions.size, 1);

	// A Build session that exits by itself tells the window and the app.
	const third = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, third, "start")).ok);
	last(third.thread).end();
	await until(() => exited().length === 1);
	assert.deepEqual(exited(), [third.thread]);
	assert.deepEqual(ended.at(-1), { owner: 1, project: PROJECT, build: third.id });
});

test("notify: only a Build session whose process exits on its own is stopped; close, a change request, a window closing and quit are not", async (t) => {
	const { dir, sessions, last, ended, stopped } = setup(t);
	// Exits on its own: stopped once, after buildEnded.
	const own = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, own, "start")).ok);
	last(own.thread).end();
	await until(() => ended.length === 1);
	assert.deepEqual(stopped, [{ owner: 1, project: PROJECT, build: own.id }]);

	// Close (the Stop Build button closes the session) and endBuild (merge, discard).
	const closed = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, closed, "start")).ok);
	await sessions.close(1, closed.thread);
	const ending = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, ending, "start")).ok);
	await sessions.endBuild(ending.thread);
	// Request changes is a message now; the session carries on.
	const changed = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, changed, "start")).ok);
	assert.ok((await sessions.requestChanges(1, PROJECT, changed)).ok);
	// A window closing, then quit.
	const windowed = target(dir);
	assert.ok((await sessions.startBuild(2, PROJECT, windowed, "start")).ok);
	await sessions.closeOwner(2, { final: true });
	await sessions.closeAll();
	assert.equal(stopped.length, 1, "none of these is stopped");

	// Discuss and Plan never notify.
	const plain = setup(t);
	const discuss = await plain.sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(discuss.ok);
	plain.last(discuss.session.id).end();
	await until(() => plain.exits.length === 1);
	assert.deepEqual(plain.stopped, []);
});

test("row 64: startBuild and resumeBuild each tell the app once, with the session already live", async (t) => {
	const { dir, sessions, started, watch } = setup(t);
	const build = target(dir);
	watch.set(build.id, build.thread);
	const once = { owner: 1, project: PROJECT, build: build.id, live: true };
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
	assert.deepEqual(started, [once], "startBuild");
	await sessions.close(1, build.thread);
	assert.equal(started.length, 1, "closing sends none");
	assert.ok((await sessions.resumeBuild(1, PROJECT, build, "resume")).ok);
	assert.deepEqual(started, [once, once], "resumeBuild");
	assert.ok((await sessions.requestChanges(1, PROJECT, build)).ok);
	assert.equal(started.length, 2, "a change request into the running session starts nothing");
	// A Discuss session isn't a Build: nothing is sent.
	assert.ok((await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" })).ok);
	assert.equal(started.length, 2);
});

// ── Opening the planner for a Build's plan change (ADR-0018) ──

const PLANNER = PLANNER_FIRST_MESSAGES.planChange;
const savedThread = (extra: Partial<ThreadInfo>): ThreadInfo =>
	({ id: randomUUID(), cli: "claude", mode: "discuss", createdAt: "2026-12-01T10:00:00.000Z", lastActiveAt: "2026-12-01T11:00:00.000Z", ...extra });

test("openPlanner: a closed thread resumes with the planChange message; Claude in Plan, Codex in its saved mode", async (t) => {
	const { sessions, last, threads } = setup(t);
	const claude = savedThread({ claudeSessionId: randomUUID() });
	const opened = await sessions.openPlanner(1, PROJECT, claude);
	assert.ok(opened.ok, JSON.stringify(opened));
	assert.deepEqual([opened.session.id, opened.session.mode], [claude.id, "plan"]);
	const launch = last(claude.id);
	assert.deepEqual([launch.input.form, launch.input.conversation, launch.input.prompt, launch.sent], ["resume", claude.claudeSessionId, "PLAN-PROMPT", [PLANNER]]);
	assert.deepEqual(threads.filter((e) => e.thread.id === claude.id).map((e) => [e.thread.mode, e.thread.claudeSessionId]), [["plan", claude.claudeSessionId]], "saved in Plan, with its conversation");

	const codex = savedThread({ cli: "codex", codexThreadId: randomUUID() });
	const reopened = await sessions.openPlanner(1, PROJECT, codex);
	assert.ok(reopened.ok, JSON.stringify(reopened));
	assert.equal(reopened.session.mode, "discuss");
	assert.deepEqual([last(codex.id).input.form, last(codex.id).input.conversation, last(codex.id).sent], ["resume", codex.codexThreadId, [PLANNER]]);
	assert.deepEqual(await sessions.openPlanner(2, PROJECT, codex), { ok: false, error: "The planner is open in another window. Close it there first.", running: true });
	await sessions.close(1, claude.id);
	assert.deepEqual([threads.at(-1)!.thread.id, threads.at(-1)!.thread.mode], [claude.id, "plan"]);
});

test("openPlanner: a live planner in this window gets the message, with no restart", async (t) => {
	const { sessions, launches, last, exits } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" });
	assert.ok(started.ok);
	const { id } = started.session;
	sessions.send(1, id, "hello");
	const opened = await sessions.openPlanner(1, PROJECT, savedThread({ id, mode: "plan", claudeSessionId: last(id).input.conversation }));
	assert.ok(opened.ok, JSON.stringify(opened));
	assert.equal(launches.length, 1, "no restart");
	assert.deepEqual(last(id).sent, ["hello", PLANNER]);
	assert.deepEqual(exits, []);
	assert.equal(sessions.live(id), true);
});

test("openPlanner: a thread with no conversation to resume starts a new one under the same thread id, in Plan", async (t) => {
	const { sessions, last } = setup(t);
	const claude = savedThread({ mode: "discuss" });
	const opened = await sessions.openPlanner(1, PROJECT, claude);
	assert.ok(opened.ok, JSON.stringify(opened));
	assert.deepEqual([opened.session.id, opened.session.mode], [claude.id, "plan"]);
	assert.deepEqual([last(claude.id).input.form, last(claude.id).sent], ["start", [PLANNER]]);

	const codex = savedThread({ cli: "codex", mode: "discuss" });
	const fresh = await sessions.openPlanner(1, PROJECT, codex);
	assert.ok(fresh.ok, JSON.stringify(fresh));
	assert.equal(fresh.session.mode, "plan", "a new Codex conversation plans");
	assert.deepEqual([last(codex.id).input.form, last(codex.id).input.prompt, last(codex.id).sent], ["start", "PLAN-PROMPT", [PLANNER]]);
});

test("openPlanner refuses a Build's thread and holds nothing", async (t) => {
	const { sessions } = setup(t);
	for (const bad of [savedThread({ mode: "build" as never, claudeSessionId: randomUUID() }), savedThread({ build: "b-000000000001", claudeSessionId: randomUUID() })]) {
		assert.deepEqual(await sessions.openPlanner(1, PROJECT, bad), { ok: false, error: "A Build's thread isn't a planner. Lokkit opens the thread that wrote the plan." });
	}
	assert.deepEqual(await sessions.openPlanner(1, PROJECT, savedThread({ id: "../x" })), { ok: false, error: "Lokkit can't open that planner." });
	assert.equal(sessions.size, 0);
});

// ── Sign-in (M7 task 12) ──

test("a signed-out CLI starts nothing, and the result says so; a signed-in one starts", async (t) => {
	const { dir, sessions, launches } = setup(t);
	writeFileSync(join(dir, "signedout"), "");
	for (const cli of ["claude", "codex"] as const) {
		assert.deepEqual(await sessions.start(1, PROJECT, { cli, mode: "discuss" }), { ok: false, error: `Not signed in to ${cli === "claude" ? "Claude Code" : "Codex"}.`, signedOut: true });
		assert.deepEqual(await sessions.authStatus(cli), { signedIn: false });
	}
	const build = await sessions.startBuild(1, PROJECT, target(dir), "start");
	assert.ok(!build.ok && build.signedOut === true, JSON.stringify(build));
	assert.deepEqual([sessions.size, launches.length], [0, 0], "nothing started");
	rmSync(join(dir, "signedout"));
	assert.deepEqual(await sessions.authStatus("claude"), { signedIn: true });
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(started.ok, JSON.stringify(started));
});

test("invariant 6: Sign in runs the CLI's own login with no flags and nothing on stdin, and a window sees only cleaned lines and a yes or no", async (t) => {
	const { dir, sessions } = setup(t);
	writeFileSync(join(dir, "signedout"), "");
	writeFileSync(join(dir, "loginok"), "");
	const lines: string[] = [];
	const result = await sessions.login("codex", (text) => lines.push(text));
	assert.deepEqual(result, { signedIn: true });
	assert.deepEqual(lines, [
		"Opening your browser: https://auth.example/authorize?scope=id_token+organizations",
		"Logged in as [email hidden]",
		"stdin was empty",
		"Done",
		"ARGS 1",
	]);
	const payloads = JSON.stringify([result, ...lines.map((text) => ({ cli: "codex", text }))]);
	assert.doesNotMatch(payloads, /someone@example\.com|Example Org/);

	// The login exits but the CLI still isn't signed in: the reason, as text.
	rmSync(join(dir, "loginok"));
	writeFileSync(join(dir, "signedout"), "");
	writeFileSync(join(dir, "loginfail"), "");
	assert.deepEqual(await sessions.login("claude", () => {}), { signedIn: false, error: "Still not signed in to Claude Code (the login exited with code 2)." });
	rmSync(join(dir, "loginfail"));
	assert.deepEqual(await sessions.login("claude", () => {}), { signedIn: false, error: "Still not signed in to Claude Code." });
});

test("Sign in: a login that can't start here gives the command to run in Terminal; one login per CLI at a time", async (t) => {
	const { dir, sessions } = setup(t);
	// An executable whose interpreter is missing: found, but it can't be started.
	writeFileSync(join(dir, "claude"), "#!/no/such/interpreter\n");
	assert.deepEqual(await sessions.login("claude", () => {}), { terminal: "claude auth login" });

	writeFileSync(join(dir, "loginok"), "");
	const first: string[] = [];
	const second: string[] = [];
	const [a, b] = await Promise.all([sessions.login("codex", (text) => first.push(text)), sessions.login("codex", (text) => second.push(text))]);
	assert.deepEqual([a, b], [{ signedIn: true }, { signedIn: true }]);
	assert.ok(first.length > 0);
	assert.deepEqual(second, [], "the second request joins the first login");
});

test("sessions.ts imports no Electron", () => {
	const source = readFileSync(fileURLToPath(new URL("./sessions.ts", import.meta.url)), "utf8");
	assert.doesNotMatch(source, /from "electron"/);
});

// ── Process helpers ──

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

test("MF-M7-1: Stop's processes are those below the app-server, sparing the CLI's own helpers and theirs", () => {
	const rows = parseCommands([
		"  100     1 /opt/codex bin/codex",
		"  101   100 /bin/zsh",
		"  102   101 /bin/sleep",
		"  103   100 /opt/codex bin/codex-code-mode-host",
		"  104   103 /usr/bin/node",
		"  105   100 /opt/codex bin/sub/tool",
		"  106     1 /bin/zsh",
		"not a row",
	].join("\n"));
	assert.equal(rows.length, 7);
	assert.deepEqual(commandsIn(rows, 100), [101, 105, 102]);
	assert.deepEqual(commandsIn(rows, 999), []);
});

// ── M8b: the conversation's log ──

test("every kept event is logged before the window gets it; deltas, status and conversation ids aren't; a start, close and resume gives the same events in order", async (t) => {
	const { sessions, last, events, store, history } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const launch = last(id);
	sessions.send(1, id, "first question");
	const said: ChatEvent[] = [
		{ type: "delta", id: "a1", text: "Thin" },
		{ type: "text", id: "a1", text: "Thinking done." },
		{ type: "tool", id: "t1", name: "Bash", summary: "ls", state: "running" },
		{ type: "tool", id: "t1", name: "Bash", summary: "ls", state: "ok", detail: "a" },
		{ type: "question", id: "L0-ask-2", questions: [{ question: "Which?", header: "", multiSelect: false, options: [{ label: "A", description: "" }] }] },
		{ type: "notice", id: "L0-notice-3", level: "info", text: "noted" },
		{ type: "status", status: "working" },
	];
	// Each kept event is in the log by the time the driver's call returns, and the window gets every event.
	const seen: number[] = [];
	const before = events.get(id)!.length;
	for (const event of said) {
		launch.emit(event);
		seen.push(store.readConversation(PROJECT, id).length);
	}
	assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 6]);
	assert.deepEqual(events.get(id)!.slice(before), said);
	const kept = store.readConversation(PROJECT, id);
	assert.deepEqual(kept.map((e) => e.type), ["user", "text", "tool", "tool", "question", "notice"]);
	assert.deepEqual(await sessions.history(1, id), kept);

	await sessions.close(1, id);
	const saved: ThreadInfo = { id, cli: "claude", mode: "discuss", createdAt: "2026-12-15T00:00:00.000Z", lastActiveAt: "2026-12-15T00:00:00.000Z", claudeSessionId: launch.input.conversation! };
	const resumed = await sessions.resume(1, PROJECT, saved);
	assert.ok(resumed.ok, JSON.stringify(resumed));
	assert.deepEqual(history.asked, [], "a thread with a log isn't imported");
	assert.deepEqual(await sessions.history(1, id), kept, "the resumed session serves the same events, in order");
	// The second launch's own numbered ids differ from the first's, so its question is a second row.
	last(id).emit({ type: "question", id: "L1-ask-2", questions: [{ question: "Which?", header: "", multiSelect: false, options: [{ label: "A", description: "" }] }] });
	assert.deepEqual((await sessions.history(1, id))!.filter((e) => e.type === "question").map((e) => e.id), ["L0-ask-2", "L1-ask-2"]);
});

test("a resumed thread with no log imports its agent's history once, before anything else is logged; then never again", async (t) => {
	const { sessions, last, events, store, history } = setup(t);
	const id = randomUUID();
	const saved: ThreadInfo = { id, cli: "codex", mode: "discuss", createdAt: "2026-12-14T00:00:00.000Z", lastActiveAt: "2026-12-14T00:00:00.000Z", codexThreadId: randomUUID() };
	history.events = [{ type: "user", id: "item-1", text: "an old question" }, { type: "text", id: "item-2", text: "an old answer" }];
	const resumed = await sessions.resume(1, PROJECT, saved);
	assert.ok(resumed.ok, JSON.stringify(resumed));
	assert.deepEqual(history.asked, [id]);
	sessions.send(1, id, "a new question");
	assert.deepEqual(store.readConversation(PROJECT, id).map((e) => e.id), ["item-1", "item-2", "L0-user-1"]);
	assert.ok(!events.get(id)!.some((e) => e.type === "notice"));
	await sessions.close(1, id);

	assert.ok((await sessions.resume(1, PROJECT, saved)).ok);
	assert.deepEqual(history.asked, [id], "imported once only");
	assert.equal(store.readConversation(PROJECT, id).length, 3);
	assert.equal(last(id).input.form, "resume");
});

test("a failed import writes nothing and shows one notice; an empty history writes nothing; both are tried again", async (t) => {
	const { sessions, events, store, history } = setup(t);
	const id = randomUUID();
	const saved: ThreadInfo = { id, cli: "claude", mode: "plan", createdAt: "2026-12-14T00:00:00.000Z", lastActiveAt: "2026-12-14T00:00:00.000Z", claudeSessionId: randomUUID() };
	history.fail = true;
	assert.ok((await sessions.resume(1, PROJECT, saved)).ok);
	assert.equal(store.hasConversation(PROJECT, id), false);
	const notices = events.get(id)!.filter((e) => e.type === "notice");
	assert.equal(notices.length, 1);
	assert.match((notices[0] as { text: string }).text, /couldn't load this conversation's earlier messages/);
	await sessions.close(1, id);

	history.fail = false;
	history.events = [];
	assert.ok((await sessions.resume(1, PROJECT, saved)).ok);
	assert.equal(store.hasConversation(PROJECT, id), false);
	await sessions.close(1, id);

	history.events = [{ type: "user", id: "old", text: "found it" }];
	assert.ok((await sessions.resume(1, PROJECT, saved)).ok);
	assert.deepEqual(history.asked, [id, id, id]);
	assert.deepEqual(store.readConversation(PROJECT, id).map((e) => e.id), ["old"]);
});

test("a Build's resume imports its history before its first message", async (t) => {
	const { dir, sessions, store, history } = setup(t);
	history.events = [{ type: "user", id: "old-1", text: "Start the Build." }, { type: "text", id: "old-2", text: "Task 1 done." }];
	const build = target(dir, "claude", { claudeSessionId: randomUUID() });
	assert.ok((await sessions.resumeBuild(1, PROJECT, build, "resume")).ok);
	assert.deepEqual(store.readConversation(PROJECT, build.thread).map((e) => e.type === "user" || e.type === "text" ? e.text : e.type), ["Start the Build.", "Task 1 done.", FIRST_MESSAGES.resume]);
	// A new Build session has nothing to import.
	const fresh = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, fresh, "start")).ok);
	assert.deepEqual(history.asked, [build.thread]);
});

test("a full log shows one notice and the session carries on; nothing more is logged", async (t) => {
	const { dir, sessions, last, events } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	sessions.send(1, id, "one");
	const path = join(dir, "store", projectKey(PROJECT), "conversations", `${id}.jsonl`);
	writeFileSync(path, `${readFileSync(path, "utf8")}${"x".repeat(MAX_CONVERSATION_BYTES - 200)}\n`);
	for (let i = 0; i < 3; i++) last(id).emit({ type: "text", id: `a${i}`, text: "y".repeat(300) });
	const notices = events.get(id)!.filter((e) => e.type === "notice");
	assert.equal(notices.length, 1);
	assert.match((notices[0] as { text: string }).text, /log is full/);
	assert.equal(events.get(id)!.filter((e) => e.type === "text").length, 3, "the window still gets every event");
	assert.equal(sessions.send(1, id, "two"), true);
	assert.ok(sessions.live(id));
});

// ── M8b: model and effort ──

const LIST = [{ id: "opus", label: "Opus 5.5", efforts: ["low", "high"] }, { id: "haiku-4-5", label: "Haiku 4.5", efforts: [] }];

test("set-model: refused until the agent lists its models, for a model or effort not in the list, and in another window; applied and saved otherwise; a resume keeps it", async (t) => {
	const { sessions, last, events, store, threads } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const launch = last(id);
	assert.deepEqual(await sessions.setModel(1, id, "opus", "low"), { ok: false, error: "This session hasn't listed its models yet.", running: true });
	launch.emit({ type: "models", models: LIST });
	assert.deepEqual(events.get(id)!.at(-1), { type: "models", models: LIST }, "the window gets the list");
	assert.deepEqual(store.models().claude?.list, LIST, "the list is saved for Build approval");
	assert.deepEqual(store.readConversation(PROJECT, id), [], "a models event isn't logged");

	assert.deepEqual(await sessions.setModel(1, id, "sonnet", undefined), { ok: false, error: "That model isn't in this session's list.", running: true });
	assert.deepEqual(await sessions.setModel(1, id, "opus", "max"), { ok: false, error: "Opus 5.5 doesn't offer that effort.", running: true });
	assert.deepEqual(await sessions.setModel(1, id, "haiku-4-5", "low"), { ok: false, error: "Haiku 4.5 doesn't offer that effort.", running: true });
	assert.deepEqual(await sessions.setModel(2, id, "opus", "low"), { ok: false, error: "That session isn't open in this window." });
	assert.deepEqual(launch.models, [], "nothing refused reached the agent");

	const changed = await sessions.setModel(1, id, "opus", "high");
	assert.ok(changed.ok && changed.session.model === "opus" && changed.session.effort === "high", JSON.stringify(changed));
	assert.deepEqual(launch.models, [["opus", "high"]]);
	// Not saved before the first message; saved with it, and every save after carries the choice.
	assert.ok(!threads.some((s) => s.thread.id === id));
	sessions.send(1, id, "hello");
	assert.deepEqual([threads.at(-1)!.thread.model, threads.at(-1)!.thread.effort], ["opus", "high"]);
	await sessions.close(1, id);

	const saved = threads.at(-1)!.thread;
	const resumed = await sessions.resume(1, PROJECT, saved);
	assert.ok(resumed.ok && resumed.session.model === "opus", JSON.stringify(resumed));
	assert.deepEqual([last(id).input.model, last(id).input.effort], ["opus", "high"], "a resume launches with the saved choice");
	// A launch with no choice carries none.
	const plain = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan" });
	assert.ok(plain.ok);
	assert.ok(!("model" in last(plain.session.id).input) && !("effort" in last(plain.session.id).input));
});

test("set-model is refused for a Build session; a Build launches with its approved model and effort", async (t) => {
	const { dir, sessions, last } = setup(t);
	const build = target(dir, "codex", { model: "gpt-b", effort: "medium" });
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
	last(build.thread).emit({ type: "models", models: [{ id: "gpt-b", label: "GPT B", efforts: ["medium"] }] });
	assert.deepEqual(await sessions.setModel(1, build.thread, "gpt-b", "medium"), { ok: false, error: "A Build's model and effort are chosen when it's approved.", running: true });
	assert.deepEqual([last(build.thread).input.model, last(build.thread).input.effort], ["gpt-b", "medium"]);
	assert.deepEqual(last(build.thread).models, []);
});

// ── M8b: the agent switch ──

test("M8b: a switch and a switch back: each a fresh session in the same thread, the old agent gone first, the first message carrying the record", async (t) => {
	const { sessions, last, threads, events, store } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" });
	assert.ok(started.ok);
	const { id } = started.session;
	sessions.send(1, id, "first ask");
	const first = last(id);
	first.emit({ type: "text", id: "a1", text: "An answer" });
	first.emit({ type: "models", models: [{ id: "m1", label: "M1", efforts: [] }] });
	assert.ok((await sessions.setModel(1, id, "m1", undefined)).ok);

	const switched = await sessions.switchSession(1, id, { cli: "codex" });
	assert.ok(switched.ok, JSON.stringify(switched));
	assert.deepEqual([switched.session.id, switched.session.cli, switched.session.mode, switched.session.model], [id, "codex", "plan", undefined]);
	assert.equal(alive(first.pid), false, "the old agent has exited");
	const codex = last(id);
	assert.deepEqual([codex.cli, codex.input.form, codex.input.conversation, codex.input.model, codex.overlapped], ["codex", "start", undefined, undefined, false]);
	assert.match(codex.input.handoff!, /^Lokkit: this conversation was with Claude Code until now\./);
	assert.match(codex.input.handoff!, /^\[1\] user: first ask$/m);
	assert.match(codex.input.handoff!, /^\[2\] agent: An answer$/m);
	// Saved with the new agent, without the old one's session id, model or effort.
	const saved = threads.at(-1)!.thread;
	assert.deepEqual([saved.cli, saved.claudeSessionId, saved.codexThreadId, saved.model], ["codex", undefined, undefined, undefined]);
	const notice = "Switched to Codex. It starts from a record of this conversation.";
	assert.ok(events.get(id)!.some((e) => e.type === "notice" && e.text === notice));
	// The old agent's late events reach neither the window nor the log.
	const count = events.get(id)!.length;
	first.emit({ type: "text", id: "late", text: "late" });
	assert.equal(events.get(id)!.length, count);

	sessions.send(1, id, "second ask");
	assert.deepEqual(codex.sent, [`${codex.input.handoff}\n\nsecond ask`]);
	const log = store.readConversation(PROJECT, id);
	assert.deepEqual(log.filter((e) => e.type === "user").map((e) => (e as { text: string }).text), ["first ask", "second ask"], "the logged rows are the user's text only");
	assert.ok(log.some((e) => e.type === "notice" && e.text === notice));
	assert.ok(threads.at(-1)!.thread.codexThreadId, "after the first message, the agent's own id is saved");
	sessions.send(1, id, "third ask");
	assert.equal(codex.sent[1], "third ask", "the record goes with the first message only");

	const back = await sessions.switchSession(1, id, { cli: "claude" });
	assert.ok(back.ok, JSON.stringify(back));
	const claude = last(id);
	assert.equal(alive(codex.pid), false);
	assert.deepEqual([claude.cli, claude.input.form], ["claude", "start"]);
	assert.notEqual(claude.input.conversation, first.input.conversation, "a new Claude conversation");
	assert.match(claude.input.handoff!, /^Lokkit: this conversation was with Codex until now\./);
	assert.match(claude.input.handoff!, /second ask/);
	assert.match(claude.input.handoff!, /notice: Switched to Codex\./);
	assert.ok(events.get(id)!.some((e) => e.type === "notice" && e.text === "Switched to Claude Code. It starts from a record of this conversation."));
});

test("M8b: each refused switch leaves the session and its agent as they were", async (t) => {
	const { dir, sessions, last, launches } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(started.ok);
	const { id } = started.session;
	sessions.send(1, id, "hello");
	const agent = last(id);
	const count = launches.length;
	const refused = async (cli: Cli, error: string | RegExp, owner = 1) => {
		const result = await sessions.switchSession(owner, id, { cli });
		assert.ok(!result.ok, JSON.stringify(result));
		if (typeof error === "string") assert.equal(result.error, error);
		else assert.match(result.error, error);
		assert.ok(alive(agent.pid) && sessions.live(id) && launches.length === count, "untouched");
		return result;
	};
	await refused("claude", "This conversation is already with Claude Code.");
	await refused("codex", "That session isn't open in this window.", 2);
	agent.emit({ type: "status", status: "working" });
	await refused("codex", "Wait for the agent to finish its turn, or stop it, then switch.");
	agent.emit({ type: "status", status: "waiting" });
	await refused("codex", "Answer the agent's question first, then switch.");
	agent.emit({ type: "status", status: "idle" });
	writeFileSync(join(dir, "signedout"), "");
	assert.deepEqual(await refused("codex", "Not signed in to Codex."), { ok: false, error: "Not signed in to Codex.", signedOut: true, running: true });
	rmSync(join(dir, "signedout"));
	const bin = readFileSync(join(dir, "codex"));
	rmSync(join(dir, "codex"));
	await refused("codex", /codex/i);
	writeFileSync(join(dir, "codex"), bin, { mode: 0o755 });
	// A Build keeps the agent it was approved with.
	const build = await sessions.startBuild(1, PROJECT, target(dir), "start");
	assert.ok(build.ok, JSON.stringify(build));
	assert.deepEqual(await sessions.switchSession(1, build.session.id, { cli: "codex" }), { ok: false, error: "A Build keeps the agent and mode it was approved with.", running: true });
	// And after all that, the switch still works.
	assert.ok((await sessions.switchSession(1, id, { cli: "codex" })).ok);
});

test("M8b: a thread with a log and no agent session id resumes as a fresh session from its log", async (t) => {
	const { sessions, last, threads } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(started.ok);
	const { id } = started.session;
	sessions.send(1, id, "hi there");
	assert.ok((await sessions.switchSession(1, id, { cli: "codex" })).ok);
	// Closed before its first message: the thread has the new agent and no session id.
	await sessions.close(1, id);
	const saved = threads.at(-1)!.thread;
	assert.deepEqual([saved.cli, saved.codexThreadId, saved.claudeSessionId], ["codex", undefined, undefined]);
	const resumed = await sessions.resume(1, PROJECT, saved);
	assert.ok(resumed.ok, JSON.stringify(resumed));
	const launch = last(id);
	assert.deepEqual([launch.cli, launch.input.form, launch.input.conversation], ["codex", "start", undefined]);
	assert.match(launch.input.handoff!, /^Lokkit: this conversation was with another session until now\./);
	assert.match(launch.input.handoff!, /^\[1\] user: hi there$/m);
	sessions.send(1, id, "next");
	assert.equal(launch.sent[0], `${launch.input.handoff}\n\nnext`);
});

// ── M8b T12: Code mode ──

const CODE_RUNNING = "A Code conversation is already running in this project. Close it first.";

test("M8b: a Code session runs in the project's checkout with the Code prompt; one per checkout, even when two start at once", async (t) => {
	const { sessions, last, launches } = setup(t);
	const [a, b] = await Promise.all([sessions.start(1, PROJECT, { cli: "claude", mode: "code" }), sessions.start(1, PROJECT, { cli: "codex", mode: "code" })]);
	const results = [a, b];
	assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results));
	assert.deepEqual(results.find((r) => !r.ok), { ok: false, error: CODE_RUNNING });
	const started = results.find((r) => r.ok)!;
	assert.ok(started.ok);
	const launch = last(started.session.id);
	assert.deepEqual([launch.input.mode, launch.input.prompt, launch.input.cwd, launches.length], ["code", "CODE-PROMPT", PROJECT, 1]);
	assert.equal(sessions.codeLive(PROJECT), true);
	// Discuss and Plan aren't limited; a Code session elsewhere isn't this one.
	assert.ok((await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" })).ok);
	// A Code session whose agent exited changes nothing, so it no longer counts.
	launch.end();
	await until(() => !sessions.codeLive(PROJECT), "the exit");
	const second = await sessions.start(1, PROJECT, { cli: "codex", mode: "code" });
	assert.ok(second.ok, JSON.stringify(second));
	await sessions.close(1, second.ok ? second.session.id : "");
	assert.equal(sessions.codeLive(PROJECT), false);
});

test("M8b: a Code resume is refused while another Code session is live, and allowed after it closes; Code never switches to Plan", async (t) => {
	const { sessions, threads } = setup(t);
	const first = await sessions.start(1, PROJECT, { cli: "claude", mode: "code" });
	assert.ok(first.ok);
	sessions.send(1, first.session.id, "rename the helper");
	assert.deepEqual(await sessions.switchToPlan(1, first.session.id), { ok: false, error: "Only a Discuss session can switch to Plan.", running: true });
	await sessions.close(1, first.session.id);
	const saved = threads.at(-1)!.thread;
	assert.equal(saved.mode, "code");
	const other = await sessions.start(1, PROJECT, { cli: "codex", mode: "code" });
	assert.ok(other.ok);
	assert.deepEqual(await sessions.resume(1, PROJECT, saved), { ok: false, error: CODE_RUNNING });
	await sessions.close(1, other.session.id);
	const resumed = await sessions.resume(1, PROJECT, saved);
	assert.ok(resumed.ok, JSON.stringify(resumed));
	assert.equal(resumed.session.mode, "code");
});

test("M8b: Switch to Code is a fresh session with the handoff, with the same agent and model; refused from Code, from a Build, and while another Code session is live", async (t) => {
	const { dir, sessions, last, threads, events } = setup(t);
	const plan = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" });
	assert.ok(plan.ok);
	const { id } = plan.session;
	sessions.send(1, id, "make the button blue");
	const old = last(id);
	old.emit({ type: "models", models: [{ id: "m1", label: "M1", efforts: ["low"] }] });
	assert.ok((await sessions.setModel(1, id, "m1", "low")).ok);

	// Another Code session in the project: refused, and the Plan session is untouched.
	const blocker = await sessions.start(1, PROJECT, { cli: "codex", mode: "code" });
	assert.ok(blocker.ok);
	assert.deepEqual(await sessions.switchSession(1, id, { mode: "code" }), { ok: false, error: CODE_RUNNING, running: true });
	assert.ok(alive(old.pid));
	await sessions.close(1, blocker.session.id);

	const switched = await sessions.switchSession(1, id, { mode: "code" });
	assert.ok(switched.ok, JSON.stringify(switched));
	assert.deepEqual([switched.session.id, switched.session.cli, switched.session.mode, switched.session.model, switched.session.effort], [id, "claude", "code", "m1", "low"]);
	assert.equal(alive(old.pid), false);
	const code = last(id);
	assert.deepEqual([code.input.mode, code.input.prompt, code.input.form, code.input.model], ["code", "CODE-PROMPT", "start", "m1"]);
	assert.notEqual(code.input.conversation, old.input.conversation);
	assert.match(code.input.handoff!, /^Lokkit: this conversation was with Claude Code in Plan until now\./);
	assert.match(code.input.handoff!, /make the button blue/);
	assert.deepEqual([threads.at(-1)!.thread.mode, threads.at(-1)!.thread.claudeSessionId], ["code", undefined]);
	assert.ok(events.get(id)!.some((e) => e.type === "notice" && /^Switched to Code\./.test(e.text)));
	assert.equal(sessions.codeLive(PROJECT), true);

	assert.deepEqual(await sessions.switchSession(1, id, { mode: "code" }), { ok: false, error: "This conversation is already in Code.", running: true });
	// A Code session may change agent, and stays Code.
	const agent = await sessions.switchSession(1, id, { cli: "codex" });
	assert.ok(agent.ok, JSON.stringify(agent));
	assert.deepEqual([agent.session.mode, agent.session.cli, sessions.codeLive(PROJECT)], ["code", "codex", true]);

	const build = await sessions.startBuild(1, PROJECT, target(dir), "start");
	assert.ok(build.ok, JSON.stringify(build));
	assert.deepEqual(await sessions.switchSession(1, build.session.id, { mode: "code" }), { ok: false, error: "A Build keeps the agent and mode it was approved with.", running: true });
});

test("invariant 4 (M8b): Lokkit never commits what a Code session changed: Sessions runs no git, and the Code prompt leaves commits to the user", () => {
	const source = readFileSync(fileURLToPath(new URL("./sessions.ts", import.meta.url)), "utf8");
	assert.doesNotMatch(source, /from "\.\/git\.ts"|from "\.\/builds\.ts"|["'`]git["'`]|commitPaths|commitAll/);
	const prompt = readFileSync(fileURLToPath(new URL("../prompts/code.md", import.meta.url)), "utf8");
	assert.match(prompt, /Don't commit, push, switch branches or rewrite history: the user reviews your changes and commits them with git\. Lokkit never commits them either\./);
});

test("M8c: a proposal card is logged before the window gets it, changes nothing of the session or its thread, and is refused once the session has ended", async (t) => {
	const { sessions, last, events, store, threads, loggedFirst } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const launch = last(id);
	assert.deepEqual(sessions.proposalContext(id), { cli: "claude", mode: "discuss", saved: { claude: undefined, codex: undefined } });
	launch.emit({ type: "models", models: LIST });
	sessions.send(1, id, "which agent?");
	const before = { token: sessions.byToken(launch.token), context: sessions.proposalContext(id), threads: threads.length, thread: threads.at(-1) };
	assert.deepEqual(before.context!.models, LIST);
	assert.deepEqual(before.context!.saved.claude, LIST, "the saved lists come from the store");

	const card = { ui: 'root = ProposalCard("Plan it", [SwitchToPlan()])', summary: "Suggestion: Switch to Plan. Plan it" };
	assert.deepEqual(sessions.postProposal(id, card), { ok: true });
	const shown = events.get(id)!.at(-1)!;
	assert.ok(shown.type === "proposal" && /^proposal-[0-9a-f-]{36}$/.test(shown.id) && shown.ui === card.ui && shown.summary === card.summary, JSON.stringify(shown));
	assert.deepEqual(loggedFirst, [true], "in the log before the window got it");
	assert.deepEqual(store.readConversation(PROJECT, id).at(-1), shown);
	// Nothing of the session, its saved thread or its agent changed.
	assert.deepEqual({ token: sessions.byToken(launch.token), context: sessions.proposalContext(id), threads: threads.length, thread: threads.at(-1) }, before);
	assert.deepEqual([launch.models, launch.stops, launch.sent.length], [[], 0, 1]);
	// A card chatEvent would refuse is refused here too, and nothing is logged or sent.
	assert.equal(sessions.postProposal(id, { ...card, summary: "two\nlines" }).ok, false);
	assert.equal(events.get(id)!.filter((e) => e.type === "proposal").length, 1);

	// Ended: closed by the user, or exited on its own.
	await sessions.close(1, id);
	assert.equal(sessions.proposalContext(id), undefined);
	assert.deepEqual(sessions.postProposal(id, card), { ok: false, error: "This session has ended, so Lokkit can't show its card." });
	const other = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan" });
	assert.ok(other.ok);
	last(other.session.id).end();
	await until(() => sessions.proposalContext(other.session.id) === undefined, "the session never ended");
	assert.equal(sessions.postProposal(other.session.id, card).ok, false);
	assert.equal(store.readConversation(PROJECT, other.session.id).filter((e) => e.type === "proposal").length, 0);
});

test("M8c: a switch may carry the new agent's model from its saved list, checked before the old agent ends", async (t) => {
	const { sessions, last, threads, store } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(started.ok);
	const { id } = started.session;
	sessions.send(1, id, "first ask");
	const first = last(id);
	// No saved list for Codex yet: refused, and the old agent runs on.
	assert.deepEqual(await sessions.switchSession(1, id, { cli: "codex", model: "gpt-6" }),
		{ ok: false, error: "Lokkit has no model list for Codex yet. Start a Codex session once to list its models.", running: true });
	store.setModels("codex", [{ id: "gpt-6", label: "GPT-6", efforts: ["medium", "high"] }]);
	assert.deepEqual(await sessions.switchSession(1, id, { cli: "codex", model: "gpt-5" }), { ok: false, error: "That model isn't in Codex's list.", running: true });
	assert.deepEqual(await sessions.switchSession(1, id, { cli: "codex", model: "gpt-6", effort: "low" }), { ok: false, error: "GPT-6 doesn't offer that effort.", running: true });
	assert.equal(alive(first.pid), true, "every refusal left the old agent running");
	assert.equal(last(id), first);

	const switched = await sessions.switchSession(1, id, { cli: "codex", model: "gpt-6", effort: "high" });
	assert.ok(switched.ok, JSON.stringify(switched));
	assert.deepEqual([switched.session.model, switched.session.effort], ["gpt-6", "high"]);
	assert.deepEqual([last(id).cli, last(id).input.model, last(id).input.effort], ["codex", "gpt-6", "high"]);
	assert.deepEqual([threads.at(-1)!.thread.model, threads.at(-1)!.thread.effort], ["gpt-6", "high"], "the thread saves them");
});

test("M8c: a new conversation may start from another's record: open in this window, not a Build, with a message; the source is left as it was", async (t) => {
	const { sessions, last, threads, events, store } = setup(t);
	const source = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(source.ok);
	const from = source.session.id;
	// Not yet messaged: nothing to start from.
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "codex", mode: "plan", from }), { ok: false, error: "That conversation has no messages yet, so there's nothing to start from." });
	sessions.send(1, from, "shape the importer");
	last(from).emit({ type: "text", id: "a1", text: "Shaped: three steps." });
	const sourceLaunch = last(from);
	const before = { log: store.readConversation(PROJECT, from), token: sessions.byToken(sourceLaunch.token), events: events.get(from)!.length, threads: threads.filter((s) => s.thread.id === from) };

	// Another window, another project, an unknown id: refused.
	assert.deepEqual(await sessions.start(2, PROJECT, { cli: "codex", mode: "plan", from }), { ok: false, error: "That conversation isn't open in this window." });
	assert.deepEqual(await sessions.start(1, "/elsewhere", { cli: "codex", mode: "plan", from }), { ok: false, error: "That conversation isn't open in this window." });
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "codex", mode: "plan", from: randomUUID() }), { ok: false, error: "That conversation isn't open in this window." });
	// A model the target agent's saved list doesn't have.
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "codex", mode: "plan", from, model: "gpt-6" }), { ok: false, error: "Lokkit has no model list for Codex yet. Start a Codex session once to list its models." });
	store.setModels("codex", [{ id: "gpt-6", label: "GPT-6", efforts: ["high"] }]);

	const started = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan", from, model: "gpt-6", effort: "high" });
	assert.ok(started.ok, JSON.stringify(started));
	const id = started.session.id;
	assert.notEqual(id, from);
	const launch = last(id);
	assert.deepEqual([launch.cli, launch.input.mode, launch.input.form, launch.input.model, launch.input.effort], ["codex", "plan", "start", "gpt-6", "high"]);
	assert.match(launch.input.handoff!, /^Lokkit: this conversation was with Claude Code in Discuss until now\./);
	assert.match(launch.input.handoff!, /^\[1\] user: shape the importer$/m);
	assert.match(launch.input.handoff!, /^\[2\] agent: Shaped: three steps\.$/m);
	// Nothing saved or logged for the new thread before its first message.
	assert.ok(!threads.some((s) => s.thread.id === id));
	assert.deepEqual(store.readConversation(PROJECT, id), []);
	sessions.send(1, id, "plan it");
	assert.deepEqual(launch.sent, [`${launch.input.handoff}\n\nplan it`], "the record goes with the first message");
	sessions.send(1, id, "and again");
	assert.equal(launch.sent[1], "and again", "and only the first");
	const notice = "Started from a record of another conversation (Claude Code in Discuss). That conversation is unchanged.";
	const log = store.readConversation(PROJECT, id);
	assert.equal(log.filter((e) => e.type === "notice" && e.text === notice).length, 1, "the notice is logged once");
	assert.ok(threads.some((s) => s.thread.id === id && s.thread.model === "gpt-6" && s.thread.claudeSessionId === undefined));
	// The source is exactly as it was.
	assert.deepEqual({ log: store.readConversation(PROJECT, from), token: sessions.byToken(sourceLaunch.token), events: events.get(from)!.length, threads: threads.filter((s) => s.thread.id === from) }, before);
	assert.equal(last(from), sourceLaunch);
	assert.equal(alive(sourceLaunch.pid), true);

	// Code: one per checkout, as today; a second is refused.
	const code = await sessions.start(1, PROJECT, { cli: "claude", mode: "code", from });
	assert.ok(code.ok, JSON.stringify(code));
	sessions.send(1, code.session.id, "build the first step");
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "codex", mode: "code", from }), { ok: false, error: "A Code conversation is already running in this project. Close it first." });
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "codex", mode: "plan", from: code.session.id }).then((r) => r.ok), true, "a Code conversation may be a source");
});

test("M8c: a Build is never a source for a new conversation", async (t) => {
	const { sessions, dir } = setup(t);
	const started = await sessions.startBuild(1, PROJECT, target(dir), "start");
	assert.ok(started.ok, JSON.stringify(started));
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "codex", mode: "plan", from: started.session.id }), { ok: false, error: "A new conversation can't start from a Build." });
});

// --- M9a: Home ---------------------------------------------------------------------------------------

const HOME_OPEN = "Home is already open in this project.";
const HOME_EDITS = "Home already edits this checkout. Ask it there, or close Home first.";

test("M9a T4: Home runs in the project's checkout with the Home prompt; one per project, even when two start at once", async (t) => {
	const { sessions, last, launches } = setup(t);
	const results = await Promise.all([sessions.start(1, PROJECT, { cli: "claude", mode: "home" }), sessions.start(1, PROJECT, { cli: "codex", mode: "home" })]);
	assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results));
	assert.deepEqual(results.find((r) => !r.ok), { ok: false, error: HOME_OPEN });
	const started = results.find((r) => r.ok)!;
	assert.ok(started.ok);
	const launch = last(started.session.id);
	assert.deepEqual([launch.input.mode, launch.input.prompt, launch.input.cwd, launches.length], ["home", "HOME-PROMPT", PROJECT, 1]);
	assert.deepEqual([sessions.homeLive(PROJECT), sessions.codeLive(PROJECT)], [true, false]);
	// Discuss and Plan aren't limited by Home.
	assert.ok((await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" })).ok);
	// A Home whose agent exited no longer counts.
	launch.end();
	await until(() => !sessions.homeLive(PROJECT), "the exit");
	const again = await sessions.start(1, PROJECT, { cli: "codex", mode: "home" });
	assert.ok(again.ok, JSON.stringify(again));
	await sessions.close(1, again.session.id);
	assert.equal(sessions.homeLive(PROJECT), false);
});

test("M9a T4: Home and Code are the checkout's one writer, in both orders, for start, resume and Switch to Code", async (t) => {
	const { sessions, threads } = setup(t);
	// Code first: Home is refused.
	const code = await sessions.start(1, PROJECT, { cli: "claude", mode: "code" });
	assert.ok(code.ok);
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "codex", mode: "home" }), { ok: false, error: CODE_RUNNING });
	sessions.send(1, code.session.id, "rename the helper");
	await sessions.close(1, code.session.id);
	const savedCode = threads.at(-1)!.thread;
	assert.equal(savedCode.mode, "code");

	// Home first: Code's start, resume and Switch to Code are refused.
	const home = await sessions.start(1, PROJECT, { cli: "claude", mode: "home" });
	assert.ok(home.ok, JSON.stringify(home));
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "codex", mode: "code" }), { ok: false, error: HOME_EDITS });
	assert.deepEqual(await sessions.resume(1, PROJECT, savedCode), { ok: false, error: HOME_EDITS });
	const plan = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" });
	assert.ok(plan.ok);
	assert.deepEqual(await sessions.switchSession(1, plan.session.id, { mode: "code" }), { ok: false, error: HOME_EDITS, running: true });
	assert.equal(sessions.codeLive(PROJECT), false);
	// A saved Home resumes only when no Home is live.
	sessions.send(1, home.session.id, "what's next?");
	await sessions.close(1, home.session.id);
	const savedHome = threads.at(-1)!.thread;
	assert.equal(savedHome.mode, "home");
	const other = await sessions.start(1, PROJECT, { cli: "codex", mode: "home" });
	assert.ok(other.ok);
	assert.deepEqual(await sessions.resume(1, PROJECT, savedHome), { ok: false, error: HOME_OPEN });
	await sessions.close(1, other.session.id);
	const resumed = await sessions.resume(1, PROJECT, savedHome);
	assert.ok(resumed.ok, JSON.stringify(resumed));
	assert.deepEqual([resumed.session.mode, resumed.session.id, sessions.homeLive(PROJECT)], ["home", savedHome.id, true]);
	// Code is still refused while the resumed Home is live, and allowed once it closes.
	assert.deepEqual(await sessions.resume(1, PROJECT, savedCode), { ok: false, error: HOME_EDITS });
	await sessions.close(1, resumed.session.id);
	const codeAgain = await sessions.resume(1, PROJECT, savedCode);
	assert.ok(codeAgain.ok, JSON.stringify(codeAgain));
});

test("M9a T4: Home changes agent and stays Home; it never becomes Discuss, Plan or Code, and nothing starts from it", async (t) => {
	const { sessions, last, events } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude", mode: "home" });
	assert.ok(home.ok);
	const { id } = home.session;
	sessions.send(1, id, "tidy the README");
	assert.deepEqual(await sessions.switchSession(1, id, { mode: "code" }), { ok: false, error: "Home already changes the checkout itself, so it stays Home.", running: true });
	assert.deepEqual(await sessions.switchToPlan(1, id), { ok: false, error: "Only a Discuss session can switch to Plan.", running: true });
	// A new conversation never starts from Home through the window's start: only Home's own handoff (task 6).
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "claude", mode: "plan", from: id }),
		{ ok: false, error: "Home hands its discussion to Plan itself: confirm on its card, or tell it to plan." });
	const switched = await sessions.switchSession(1, id, { cli: "codex" });
	assert.ok(switched.ok, JSON.stringify(switched));
	assert.deepEqual([switched.session.id, switched.session.cli, switched.session.mode, sessions.homeLive(PROJECT)], [id, "codex", "home", true]);
	const next = last(id);
	assert.deepEqual([next.input.mode, next.input.prompt, next.input.cwd], ["home", "HOME-PROMPT", PROJECT]);
	assert.match(next.input.handoff!, /tidy the README/);
	assert.ok(events.get(id)!.some((e) => e.type === "notice" && /^Switched to Codex/.test(e.text)));
	// The agent switch doesn't count its own old session as a second Home.
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "claude", mode: "home" }), { ok: false, error: HOME_OPEN });
});

test("M9a T5: checkoutBusy names a live Code session or Home in a turn; a hold refuses Home's and Code's messages and starts until released", async (t) => {
	const { sessions, last, events, threads } = setup(t);
	assert.equal(sessions.checkoutBusy(PROJECT), undefined);
	const home = await sessions.start(1, PROJECT, { cli: "claude", mode: "home" });
	assert.ok(home.ok);
	const { id } = home.session;
	const launch = last(id);
	for (const status of ["working", "waiting", "starting"] as const) {
		launch.emit({ type: "status", status });
		assert.equal(sessions.checkoutBusy(PROJECT), "home", status);
	}
	launch.emit({ type: "status", status: "idle" });
	assert.equal(sessions.checkoutBusy(PROJECT), undefined, "an idle Home doesn't stop a merge");
	// A Plan session in a turn never holds up the checkout.
	const plan = await sessions.start(1, PROJECT, { cli: "codex", mode: "plan" });
	assert.ok(plan.ok);
	last(plan.session.id).emit({ type: "status", status: "working" });
	assert.equal(sessions.checkoutBusy(PROJECT), undefined);

	// Held: Home's message is refused with a notice that isn't logged, and nothing reaches the agent.
	const NOTICE = "Lokkit is merging into this checkout. Send again in a moment.";
	const release = sessions.holdCheckout(PROJECT, NOTICE);
	const sent = launch.sent.length;
	assert.equal(sessions.send(1, id, "rename the helper"), false);
	assert.equal(launch.sent.length, sent);
	assert.ok(events.get(id)!.some((e) => e.type === "notice" && e.level === "error" && e.text === NOTICE));
	// A Plan session's message still goes through; a Home or Code start is refused with the notice.
	assert.equal(sessions.send(1, plan.session.id, "go on"), true);
	await sessions.close(1, id);
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "claude", mode: "home" }), { ok: false, error: NOTICE });
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "claude", mode: "code" }), { ok: false, error: NOTICE });
	// Released (twice is harmless): the next start and message pass.
	release();
	release();
	const again = await sessions.start(1, PROJECT, { cli: "claude", mode: "home" });
	assert.ok(again.ok, JSON.stringify(again));
	assert.equal(sessions.send(1, again.session.id, "rename the helper"), true);
	assert.deepEqual(last(again.session.id).sent, ["rename the helper"]);
	assert.ok(threads.length > 0);
	// Two holds at once: released one at a time.
	const a = sessions.holdCheckout(PROJECT, NOTICE);
	const b = sessions.holdCheckout(PROJECT, "Lokkit is setting up the docs in this checkout. Send again in a moment.");
	a();
	assert.equal(sessions.send(1, again.session.id, "x"), false);
	b();
	assert.equal(sessions.send(1, again.session.id, "x"), true);
	// A Code session is busy as long as it's live, idle or not.
	await sessions.close(1, again.session.id);
	const code = await sessions.start(1, PROJECT, { cli: "claude", mode: "code" });
	assert.ok(code.ok);
	assert.equal(sessions.checkoutBusy(PROJECT), "code");
});

test("M9a T6: the window's handoff starts a Plan conversation from Home's record with the fixed message; the window is told, Home gets a notice and stays as it was", async (t) => {
	const { sessions, last, launches, events, threads, store, opened } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude", mode: "home" });
	assert.ok(home.ok);
	const { id } = home.session;
	const homeLaunch = last(id);
	assert.deepEqual(await sessions.planHandoff(1, id, { cli: "codex" }), { ok: false, error: "Home has no message from you yet, so there's nothing to plan from." });
	sessions.send(1, id, "let's add a login form");
	const count = launches.length;
	const result = await sessions.planHandoff(1, id, { cli: "codex" });
	assert.ok(result.ok, JSON.stringify(result));
	const planner = result.session;
	assert.notEqual(planner.id, id);
	assert.deepEqual([planner.cli, planner.mode, launches.length], ["codex", "plan", count + 1]);
	const launch = last(planner.id);
	assert.deepEqual([launch.input.mode, launch.input.prompt, launch.input.cwd, launch.input.form], ["plan", "PLAN-PROMPT", PROJECT, "start"]);
	// The planner's first message: Home's record, then the fixed handoff text. Nothing agent-written leads it.
	assert.equal(launch.sent.length, 1);
	assert.match(launch.sent[0]!, /^Lokkit: this conversation was with Claude Code in Home until now\./);
	assert.match(launch.sent[0]!, /let's add a login form/);
	assert.ok(launch.sent[0]!.endsWith(`\n\n${PLANNER_FIRST_MESSAGES.handoff}`));
	// The window learns of it; the planner's thread is saved as Plan; Home gets Lokkit's notice.
	assert.deepEqual(opened, [{ owner: 1, session: planner }]);
	assert.deepEqual(threads.filter((x) => x.thread.id === planner.id).at(-1)?.thread.mode, "plan");
	assert.ok(events.get(id)!.some((e) => e.type === "notice" && e.level === "info" && e.text === "Planning started with Codex · Default model."));
	assert.ok(events.get(planner.id)!.some((e) => e.type === "notice" && e.text === "Started from a record of your Home conversation, which is unchanged."));
	// Home is untouched: the same process, still Home, still live; nothing was sent to it.
	assert.deepEqual([last(id), homeLaunch.sent.length, sessions.homeLive(PROJECT)], [homeLaunch, 1, true]);
	// A model from the saved list: its label in the notice.
	store.setModels("claude", [{ id: "m1", label: "Opus", efforts: ["low", "high"] }]);
	sessions.send(1, id, "and a logout button");
	const named = await sessions.planHandoff(1, id, { cli: "claude", model: "m1", effort: "high" });
	assert.ok(named.ok, JSON.stringify(named));
	assert.deepEqual([named.session.model, named.session.effort, last(named.session.id).input.model, last(named.session.id).input.effort], ["m1", "high", "m1", "high"]);
	assert.ok(events.get(id)!.some((e) => e.type === "notice" && e.text === "Planning started with Claude Code · Opus."));
});

test("M9a T6: start_plan's path is once per user message, counted with the window's click; only a live Home of its own hands off", async (t) => {
	const { sessions, events, store, opened } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude", mode: "home" });
	assert.ok(home.ok);
	const { id } = home.session;
	sessions.send(1, id, "plan the importer");
	const ONCE = { ok: false, error: "A Plan conversation already started from this message. Tell the user, and wait for their next message." };
	// The tool (no owner: the relay named the session), with no agent named: Home's own agent.
	const first = await sessions.planHandoff(undefined, id, {});
	assert.ok(first.ok, JSON.stringify(first));
	assert.equal(first.session.cli, "claude");
	assert.deepEqual(await sessions.planHandoff(undefined, id, { cli: "codex" }), ONCE);
	// Two calls in one turn at once: one passes.
	sessions.send(1, id, "and the exporter");
	const both = await Promise.all([sessions.planHandoff(undefined, id, {}), sessions.planHandoff(undefined, id, {})]);
	assert.equal(both.filter((r) => r.ok).length, 1, JSON.stringify(both));
	// A click counts as this message's handoff too; the user's next message allows one more.
	sessions.send(1, id, "one more");
	assert.ok((await sessions.planHandoff(1, id, { cli: "codex" })).ok);
	assert.deepEqual(await sessions.planHandoff(undefined, id, {}), ONCE);
	assert.equal(opened.length, 3);
	assert.equal(events.get(id)!.filter((e) => e.type === "notice" && /^Planning started with/.test(e.text)).length, 3);

	// Refusals start nothing.
	const plan = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" });
	assert.ok(plan.ok);
	sessions.send(1, plan.session.id, "x");
	assert.deepEqual(await sessions.planHandoff(1, plan.session.id, { cli: "claude" }), { ok: false, error: "Only Home hands a discussion to Plan." });
	assert.deepEqual(await sessions.planHandoff(undefined, plan.session.id, {}), { ok: false, error: "Only Home hands a discussion to Plan." });
	sessions.send(1, id, "next");
	assert.deepEqual(await sessions.planHandoff(2, id, { cli: "claude" }), { ok: false, error: "Only Home hands a discussion to Plan." }, "another window's Home");
	assert.deepEqual(await sessions.planHandoff(1, id, { cli: "codex", model: "m1" }), { ok: false, error: "Lokkit has no model list for Codex yet. Start a Codex session once to list its models." });
	store.setModels("codex", [{ id: "g1", label: "G1", efforts: ["low"] }]);
	assert.deepEqual(await sessions.planHandoff(1, id, { cli: "codex", model: "g1", effort: "high" }), { ok: false, error: "G1 doesn't offer that effort." });
	assert.deepEqual(await sessions.planHandoff(1, id, { cli: "codex", effort: "low" }), { ok: false, error: "An effort needs a model." });
	assert.equal(opened.length, 3);
	await sessions.close(1, id);
	assert.deepEqual(await sessions.planHandoff(undefined, id, {}), { ok: false, error: "Only Home hands a discussion to Plan." });
});

test("M9a T6: a failed planner launch starts nothing and saves nothing, and leaves the message's handoff unused", async (t) => {
	const { dir, sessions, threads, events, opened, launches } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude", mode: "home" });
	assert.ok(home.ok);
	const { id } = home.session;
	sessions.send(1, id, "plan the importer");
	// The planner's agent isn't signed in: its launch fails before any process starts.
	writeFileSync(join(dir, "signedout"), "");
	const count = launches.length;
	const saved = threads.length;
	const failed = await sessions.planHandoff(undefined, id, { cli: "codex" });
	assert.equal(failed.ok, false);
	assert.deepEqual([launches.length, threads.length, opened.length], [count, saved, 0]);
	assert.ok(!events.get(id)!.some((e) => e.type === "notice" && /^Planning started/.test(e.text)));
	// The same message may try again once the agent is signed in.
	rmSync(join(dir, "signedout"));
	const again = await sessions.planHandoff(undefined, id, { cli: "codex" });
	assert.ok(again.ok, JSON.stringify(again));
	assert.equal(opened.length, 1);
});

// ── M9b T3: planner notifications ──

test("M9b T3: a Plan session reports asks on waiting and replied when a turn ends; never at launch, twice for one wait, or after it closed", async (t) => {
	const { sessions, last, planner } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" });
	assert.ok(started.ok, JSON.stringify(started));
	const agent = last(started.session.id);
	assert.deepEqual(planner, [], "starting to idle is the launch, not a reply");
	agent.emit({ type: "status", status: "working" });
	agent.emit({ type: "status", status: "waiting" });
	agent.emit({ type: "status", status: "waiting" });
	agent.emit({ type: "status", status: "working" });
	agent.emit({ type: "status", status: "idle" });
	agent.emit({ type: "status", status: "idle" });
	agent.emit({ type: "status", status: "waiting" });
	agent.emit({ type: "status", status: "idle" });
	assert.deepEqual(planner, [`1 ${PROJECT} asks`, `1 ${PROJECT} replied`, `1 ${PROJECT} asks`, `1 ${PROJECT} replied`]);
	await sessions.close(1, started.session.id);
	agent.emit({ type: "status", status: "working" });
	agent.emit({ type: "status", status: "idle" });
	assert.equal(planner.length, 4, "a closed session's late events report nothing");
});

test("M9b row 75: a turn the user stopped ends without a reply; the next turn's end is one, and a Stop while idle changes nothing", async (t) => {
	const { sessions, last, planner } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" });
	assert.ok(started.ok, JSON.stringify(started));
	const agent = last(started.session.id);
	agent.emit({ type: "status", status: "working" });
	assert.equal(sessions.stop(1, started.session.id), true);
	agent.emit({ type: "status", status: "idle" });
	assert.deepEqual(planner, [], "a stopped turn isn't a reply");
	agent.emit({ type: "status", status: "working" });
	agent.emit({ type: "status", status: "waiting" });
	assert.equal(sessions.stop(1, started.session.id), true);
	agent.emit({ type: "status", status: "idle" });
	assert.deepEqual(planner, [`1 ${PROJECT} asks`], "stopped while asking: the ask was reported, the end isn't a reply");
	assert.equal(sessions.stop(1, started.session.id), true);
	agent.emit({ type: "status", status: "working" });
	agent.emit({ type: "status", status: "idle" });
	assert.deepEqual(planner, [`1 ${PROJECT} asks`, `1 ${PROJECT} replied`], "a Stop while idle leaves the next reply alone");
});

test("M9b T3: Discuss, Code, Home and Build sessions never report; a Discuss session switched to Plan does from then on", async (t) => {
	const { dir, sessions, last, planner } = setup(t);
	const turn = (id: string) => {
		const agent = last(id);
		for (const status of ["working", "waiting", "idle"] as const) agent.emit({ type: "status", status });
	};
	const discuss = await sessions.start(1, PROJECT, { cli: "claude", mode: "discuss" });
	assert.ok(discuss.ok);
	turn(discuss.session.id);
	const code = await sessions.start(1, PROJECT, { cli: "codex", mode: "code" });
	assert.ok(code.ok, JSON.stringify(code));
	turn(code.session.id);
	await sessions.close(1, code.session.id);
	const home = await sessions.start(1, PROJECT, { cli: "codex", mode: "home" });
	assert.ok(home.ok, JSON.stringify(home));
	turn(home.session.id);
	const build = await sessions.startBuild(1, PROJECT, target(dir), "start");
	assert.ok(build.ok, JSON.stringify(build));
	turn(build.session.id);
	assert.deepEqual(planner, []);

	sessions.send(1, discuss.session.id, "hello");
	assert.ok((await sessions.switchToPlan(1, discuss.session.id)).ok);
	turn(discuss.session.id);
	assert.deepEqual(planner, [`1 ${PROJECT} asks`, `1 ${PROJECT} replied`]);
});

test("M9b T3: a throw in the report reaches neither the driver nor the session", async (t) => {
	const { sessions, last, events, planner, plannerThrows } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" });
	assert.ok(started.ok);
	const { id } = started.session;
	const agent = last(id);
	plannerThrows.on = true;
	const errors: string[] = [];
	const original = console.error;
	console.error = (...args: unknown[]) => void errors.push(args.map(String).join(" "));
	try {
		agent.emit({ type: "status", status: "working" });
		assert.doesNotThrow(() => agent.emit({ type: "status", status: "idle" }));
	} finally {
		console.error = original;
	}
	assert.deepEqual(planner, []);
	assert.match(errors.join("\n"), /couldn't report a planner's state: boom/);
	assert.equal(sessions.live(id), true);
	// The status still reached the window after the throw.
	assert.deepEqual(events.get(id)!.filter((e) => e.type === "status").at(-1), { type: "status", status: "idle" });
});

// --- M9c: Lokkit asks Home what's next -----------------------------------------------------------------

test("M9c T4: Lokkit's message to an idle Home: the fixed text to the agent, its notice shown and logged, no user row, no user message counted, and start_plan waits for the user", async (t) => {
	for (const cli of ["claude", "codex"] as const) {
		const { sessions, last, events, store, opened } = setup(t);
		const home = await sessions.start(1, PROJECT, { cli, mode: "home" });
		assert.ok(home.ok);
		const { id } = home.session;
		// Before any user message: asked, and it counts none, so there's still nothing to plan from.
		assert.deepEqual(sessions.whatNow(1, id), { ok: true, asked: true }, cli);
		assert.deepEqual(await sessions.planHandoff(1, id, {}), { ok: false, error: "Home has no message from you yet, so there's nothing to plan from." });
		sessions.send(1, id, "plan the importer later");
		const before = (events.get(id) ?? []).length;
		assert.deepEqual(sessions.whatNow(1, id), { ok: true, asked: true }, cli);
		// The agent got exactly the fixed text each time, around the user's message.
		assert.deepEqual(last(id).sent, [HOME_WHAT_NOW, "plan the importer later", HOME_WHAT_NOW], cli);
		// The window got Lokkit's notice and no user row for it; the log keeps the same.
		const added = events.get(id)!.slice(before);
		assert.deepEqual(added.map((e) => e.type), ["notice"], cli);
		const notice = added[0] as Extract<ChatEvent, { type: "notice" }>;
		assert.deepEqual([notice.level, notice.text], ["info", WHAT_NOW_NOTICE]);
		assert.match(notice.id, /^what-now-[0-9a-f-]{36}$/);
		const logged = store.readConversation(PROJECT, id);
		assert.deepEqual(logged.filter((e) => e.type === "user").map((e) => (e as { text: string }).text), ["plan the importer later"], cli);
		assert.equal(logged.filter((e) => e.type === "notice" && e.text === WHAT_NOW_NOTICE).length, 2, cli);
		// In the turn Lokkit started, start_plan is refused; nothing opens.
		assert.deepEqual(await sessions.planHandoff(undefined, id, {}), { ok: false, error: WHAT_NOW_NO_PLAN }, cli);
		assert.equal(opened.length, 0);
		// The user's next message shows as theirs again, and start_plan may follow it.
		sessions.send(1, id, "yes, plan it");
		assert.ok(events.get(id)!.some((e) => e.type === "user" && e.text === "yes, plan it"), cli);
		const planned = await sessions.planHandoff(undefined, id, {});
		assert.ok(planned.ok, JSON.stringify(planned));
	}
});

test("M9c T4: skipped, with nothing sent, shown or logged: Home working, waiting, ended or held; a Plan or Code session; another window's Home", async (t) => {
	const { sessions, last, events, store, exits } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude", mode: "home" });
	assert.ok(home.ok);
	const { id } = home.session;
	const launch = last(id);
	const quiet = (sid: string) => [last(sid).sent.length, (events.get(sid) ?? []).length, store.readConversation(PROJECT, sid).length];
	const start = quiet(id);
	launch.emit({ type: "status", status: "working" });
	assert.deepEqual(sessions.whatNow(1, id), { ok: false, error: "Skipped: Home isn't idle." });
	launch.emit({ type: "status", status: "waiting" });
	assert.deepEqual(sessions.whatNow(1, id), { ok: false, error: "Skipped: Home isn't idle." });
	launch.emit({ type: "status", status: "idle" });
	const marker = quiet(id);
	assert.equal(start[0], marker[0]);
	const release = sessions.holdCheckout(PROJECT, "Lokkit is merging into this checkout. Send again in a moment.");
	assert.deepEqual(sessions.whatNow(1, id), { ok: false, error: "Skipped: Lokkit holds the checkout." });
	release();
	assert.deepEqual(sessions.whatNow(2, id), { ok: false, error: "Skipped: that isn't this window's Home." });
	assert.deepEqual(quiet(id), marker, "nothing sent, shown or logged");
	const plan = await sessions.start(1, PROJECT, { cli: "claude", mode: "plan" });
	assert.ok(plan.ok);
	assert.deepEqual(sessions.whatNow(1, plan.session.id), { ok: false, error: "Skipped: that isn't this window's Home." });
	assert.deepEqual(last(plan.session.id).sent, []);
	// An ended Home: its agent exited on its own, its tab still open.
	launch.end();
	for (const deadline = Date.now() + 5000; !exits.some((e) => e.id === id) && Date.now() < deadline;) await pause(20);
	assert.ok(exits.some((e) => e.id === id), "Home's agent exited");
	assert.deepEqual(sessions.whatNow(1, id), { ok: false, error: "Skipped: Home isn't running." });
	assert.deepEqual(quiet(id), marker);
	await sessions.close(1, id);
	const code = await sessions.start(1, PROJECT, { cli: "codex", mode: "code" });
	assert.ok(code.ok, JSON.stringify(code));
	assert.deepEqual(sessions.whatNow(1, code.session.id), { ok: false, error: "Skipped: that isn't this window's Home." });
	assert.deepEqual(last(code.session.id).sent, []);
});

test("M9c T5: liveSessions lists the project's running sessions with their agent, mode and status, and no ended or closed one", async (t) => {
	const { sessions, last, exits } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude", mode: "home" });
	const plan = await sessions.start(2, PROJECT, { cli: "codex", mode: "plan" });
	const gone = await sessions.start(1, PROJECT, { cli: "codex", mode: "discuss" });
	assert.ok(home.ok && plan.ok && gone.ok);
	last(plan.session.id).emit({ type: "status", status: "working" });
	await sessions.close(1, gone.session.id);
	assert.deepEqual(sessions.liveSessions(PROJECT), [
		{ thread: home.session.id, cli: "claude", mode: "home", status: "idle" },
		{ thread: plan.session.id, cli: "codex", mode: "plan", status: "working" },
	]);
	assert.deepEqual(sessions.liveSessions(`${PROJECT}-other`), []);
	last(plan.session.id).end();
	for (const deadline = Date.now() + 5000; !exits.some((e) => e.id === plan.session.id) && Date.now() < deadline;) await pause(20);
	assert.deepEqual(sessions.liveSessions(PROJECT).map((s) => s.thread), [home.session.id]);
});

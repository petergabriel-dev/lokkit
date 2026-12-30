import { strict as assert } from "node:assert";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { sentText, type SendExtras } from "./attachments.ts";
import type { DriverSession } from "./claude.ts";
import type { CommandSpec } from "./commands.ts";
import { CONNECTIONS_APPROVED, CONNECTIONS_SIGN_IN, CONNECTIONS_UNCHANGED, claudeOptions, codexLaunch, FIRST_MESSAGES, parseSend, type Confirmation, type MessagePart, CHECKOUT_FREE, CHECKOUT_GRANTED, CHECKOUT_REFUSED, CHECKOUT_DOCS, CHECKOUT_MERGE, HOME_WHAT_NOW, ORDER_PLAN_NOTICE, ORDER_PLAN_READY, PLANNER_FIRST_MESSAGES, WHAT_NOW_NOTICE, WHAT_NOW_NO_PLAN, WORK_CHANGED, WORK_TURN, type AddedServer, type AgentInput, type ChatEvent, type Cli, type Connector, type ProjectStateView, type SessionInfo, type SignInResult, type UsageInput, type UsageResult } from "./policy.ts";
import { commandsIn, cwdOrphans, killGroup, parseCommands, parseCwd, parseTree, readLoginPath, COMMAND_GONE, SEND_GONE, Sessions, type HeldSwitch, SKILL_CHANGED, SKILLS_CANCELED, sweeps, type BuildTarget, type SplitProposal, type SessionFeature, type SessionOptions, type ReadConnectors, type ReadUsage, type StartDriver, type ThreadInfo, type TreeProc } from "./sessions.ts";
import { readCodexUsage } from "./codex.ts";
import { MAX_CONVERSATION_BYTES, projectKey, Store } from "./store.ts";
import { buildHandoff, conversationRows, HANDOFF_END } from "./handoff.ts";
import { ITEMS_END, ITEMS_HEADER, skillId } from "./skills.ts";
import { chatFrom } from "../renderer/chat.ts";
import { threadRows } from "../renderer/rows.ts";
import { draftMessage, type Draft } from "../renderer/draft.ts";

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
const PROMPTS = { plan: "PLAN-PROMPT", build: "BUILD-PROMPT", home: "HOME-PROMPT" };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** One agent process a fake driver started: what Sessions gave it, and what it was told since. */
interface Launch {
	cli: Cli;
	input: AgentInput;
	/** The relay token in its MCP configuration. */
	token: string;
	pid: number;
	sent: string[];
	/** M11a: each message's attachments, as the driver got them; undefined for a message with none. */
	extras: (SendExtras | undefined)[];
	/** Each setModel call. */
	models: [string, string | undefined][];
	/** The instructions each message carried, where it carried any. */
	instructed: string[];
	stops: number;
	answers: { id: string; answers: Record<string, string> }[];
	/** Each email click it was given. */
	emails: [string, boolean][];
	closed: boolean;
	done: boolean;
	/** Another process of the same session was still running when this one started. */
	overlapped: boolean;
	/** Sends an event as the agent would. */
	emit(event: ChatEvent): void;
	/** Says its turn ended, as the real drivers do before a message that waited starts the next one. */
	turnEnd(): void;
	/** Says how one of the user's MCP servers is. */
	server(name: string, now: "ready" | "failed" | "signIn"): void;
	/** Ends the agent's process on its own, as a crash or the agent quitting does. */
	end(): void;
	/** M11c: the command ids the driver lists, each run it was asked for, and what a run answers. */
	listed: string[];
	ran: { id: string; values: unknown }[];
	runAnswer: () => Promise<{ ok: true } | { ok: false; error: string }>;
	/** The servers it was asked for again, a list per time. */
	retried: string[][];
}

function setup(t: { after(fn: () => unknown): void }, envExtra: Record<string, string> = {}, { worktrees = true, mcpAllowlist, addedServers, decrypt, failStart, confirm, skillsFolder, commands, saves, statusTimeoutMs, usage, connectors, connectorsOn, signInTimes, signInStatus, heard, feature, halted }: { /** Each word of `halted`, as it came. */ halted?: string[]; /** The feature a saved planner plans a piece of. */ feature?: SessionOptions["feature"]; signInTimes?: (name: string, cli: Cli) => number; signInStatus?: (name: string, cli: Cli) => Promise<SignInResult>; /** Each server a session said it reached, or needs a sign-in for. */ heard?: string[]; connectors?: ReadConnectors; connectorsOn?: Connector[]; usage?: Readonly<Record<Cli, ReadUsage>>; statusTimeoutMs?: number; /** Threads go to the store too, as in the app. */ saves?: boolean; worktrees?: boolean; mcpAllowlist?: string[]; addedServers?: AddedServer[]; decrypt?: (encrypted: string) => Promise<{ ok: true; text: string } | { ok: false; error: string }>; failStart?: boolean | (() => boolean); confirm?: (owner: number, confirmation: Confirmation) => Promise<boolean>; skillsFolder?: string; commands?: readonly CommandSpec[] } = {}) {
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
	// M11a: likewise for each user row that carried attachments.
	const userLoggedFirst: boolean[] = [];
	// M9a: each session Lokkit opened for a window by itself: a planner from Home's handoff.
	const opened: { owner: number; session: SessionInfo }[] = [];
	// M10c: each claim's release, as "<project> <id>".
	const released: string[] = [];
	// M9b: each planner event, as "<owner> <project> <kind>".
	const planner: string[] = [];
	/** Each "waiting for your approval", as "<owner> <project>". */
	const approvals: string[] = [];
	const plannerThrows = { on: false };
	// What the next agents wait for before they are ready; unset, they are at once.
	const hold: { ready?: Promise<void>; /** Called as an agent is asked to end, before it has. */ closing?: () => void } = {};
	// Orders: each idle event, as "<owner> <id> <mode>".
	const idles: string[] = [];
	// Each time a conversation could take Lokkit's message with no turn's end, by project.
	const frees: string[] = [];
	// Each conversation's log, in a real store in the test's folder.
	const store = new Store(join(dir, "store"));
	// What each driver's history() returns, and the sessions it was asked for.
	const history: { events: ChatEvent[]; fail: boolean; asked: string[] } = { events: [{ type: "user", id: "earlier", text: "an earlier message" }], fail: false, asked: [] };

	const fake = (cli: Cli): StartDriver => (input, onEvent, onServer, onTurnEnd) => {
		if (typeof failStart === "function" ? failStart() : failStart) throw new Error("the agent didn't start");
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
			cli, input, token: input.mcp.env.LOKKIT_TOKEN!, pid: child.pid!, sent: [], extras: [], models: [], instructed: [], stops: 0, answers: [], emails: [], closed: false, done: false,
			overlapped: launches.some((l) => l.input.session === id && !l.done),
			emit: onEvent,
			turnEnd: () => onTurnEnd?.(),
			server: (name, now) => onServer?.(name, now),
			end: () => child.stdin.end(),
			listed: [], ran: [], retried: [], runAnswer: async () => ({ ok: true }),
		};
		launches.push(launch);
		// As the real drivers do: the conversation's id, then idle. A new Codex thread gets its id here.
		onEvent({ type: "conversation", id: input.conversation ?? randomUUID() });
		onEvent({ type: "status", status: "idle" });
		let handoff = input.handoff;
		const driver: DriverSession = {
			pid: child.pid,
			// M11c: no commands until a test gives some.
			commands: async () => [...launch.listed],
			runCommand: async (command, values) => {
				launch.ran.push({ id: command, values });
				return launch.runAnswer();
			},
			get exitCode() {
				return launch.done ? exitCode ?? 1 : exitCode;
			},
			send(text, instructions, extras) {
				// As the real drivers do: the handoff goes before the first message only (M8b).
				launch.sent.push(handoff === undefined ? text : `${handoff}\n\n${text}`);
				launch.extras.push(extras);
				handoff = undefined;
				if (instructions !== undefined) launch.instructed.push(instructions);
				// As the real drivers do: a per-launch prefix on the ids it numbers itself, and the attachments on the row.
				onEvent({ type: "user", id: `L${launches.indexOf(launch)}-user-${launch.sent.length}`, text, ...(extras?.attachments.length ? { attachments: [...extras.attachments] } : {}) });
			},
			async stop() {
				launch.stops += 1;
			},
			answer(question, answers) {
				launch.answers.push({ id: question, answers });
				return question === "ask-1";
			},
			answerEmail(email, send) {
				launch.emails.push([email, send]);
				return email === "e1";
			},
			async setModel(model, effort) {
				launch.models.push([model, effort]);
			},
			async history() {
				history.asked.push(id);
				if (history.fail) throw new Error("no history");
				return history.events;
			},
			ready: hold.ready ?? Promise.resolve(),
			retryServers: (names) => void launch.retried.push([...names]),
			async close() {
				launch.closed = true;
				hold.closing?.();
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
				if (event.type === "proposal" || (event.type === "notice" && event.plan)) loggedFirst.push(store.readConversation(PROJECT, id).some((e) => e.type === event.type && e.id === event.id));
				if (event.type === "user" && event.attachments) userLoggedFirst.push(store.readConversation(PROJECT, id).some((e) => e.type === "user" && e.id === event.id));
				events.set(id, [...(events.get(id) ?? []), event]);
			},
			exit: (owner, id, exitCode) => exits.push({ owner, id, exitCode }),
			thread: (owner, project, thread) => {
				threads.push({ owner, project, thread });
				if (saves) store.upsertThread(project, thread);
			},
			buildEnded: (owner, project, build) => ended.push({ owner, project, build }),
			buildStopped: (owner, project, build) => stopped.push({ owner, project, build }),
			buildStarted: (owner, project, build) => {
				const thread = watch.get(build);
				started.push({ owner, project, build, ...(thread ? { live: sessions.live(thread) } : {}) });
			},
			buildInput: (_owner, _project, build) => inputs.push(build),
			opened: (owner, session) => opened.push({ owner, session }),
			released: (project, id) => released.push(`${project} ${id}`),
			planner: (owner, project, kind) => {
				if (plannerThrows.on) throw new Error("boom");
				planner.push(`${owner} ${project} ${kind}`);
			},
			approval: (owner, project) => approvals.push(`${owner} ${project}`),
			idle: (owner, _project, id, mode) => idles.push(`${owner} ${id} ${mode}`),
			free: (project) => frees.push(project),
			halted: (_id, what) => void halted?.push(what),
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
		...(addedServers ? { addedServers: () => addedServers } : {}),
		...(connectorsOn ? { connectorsOn: () => connectorsOn } : {}),
		...(decrypt ? { decrypt } : {}),
		...(signInTimes ? { signInTimes } : {}),
		...(signInStatus ? { signInStatus } : {}),
		...(feature ? { feature } : {}),
		...(heard ? { serverHeard: (name, cli, needed) => void heard.push(`${cli} ${name} ${needed}`) } : {}),
		drivers: { claude: fake("claude"), codex: fake("codex") },
		...(confirm ? { confirm } : {}),
		...(skillsFolder ? { skillsFolder } : {}),
		...(commands ? { commands } : {}),
		...(statusTimeoutMs !== undefined ? { statusTimeoutMs } : {}),
		// No test reads a real agent's limits.
		usage: usage ?? { claude: async () => assert.fail("no usage reader"), codex: async () => assert.fail("no usage reader") },
		connectors: connectors ?? (async () => assert.fail("no connector reader")),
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
	return { dir, data, sessions, output, events, launches, last, exits, threads, waitFor, ended, stopped, started, watch, inputs, store, history, loggedFirst, userLoggedFirst, opened, planner, plannerThrows, approvals, released, idles, frees, hold };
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

test("a Claude Home session: its driver gets the checked input, its events reach its window, and close leaves no process", async (t) => {
	const { dir, data, sessions, events, last, exits, waitFor, store } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	assert.equal(result.session.version, "9.9.9");
	const launch = last(id);
	const { input } = launch;
	assert.deepEqual([input.mode, input.form, input.cwd, input.prompt, input.session, input.dataDir, input.pluginDir], ["home", "start", PROJECT, "HOME-PROMPT", id, data, join(dir, "plugin")]);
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
	const result = await sessions.start(1, PROJECT, { cli: "codex" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const launch = last(id);
	assert.equal(launch.input.prompt, "HOME-PROMPT");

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
	const quiet = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(quiet.ok);
	last(quiet.session.id).end();
	await until(() => exits.length === 1);
	assert.deepEqual(exits, [{ owner: 1, id: quiet.session.id, exitCode: 0 }]);
	assert.equal(threads.length, 0, "nothing to resume: no message was sent");

	const talked = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(talked.ok);
	const { id } = talked.session;
	assert.equal(sessions.send(1, id, "first"), true);
	assert.equal(sessions.send(1, id, "second"), true);
	assert.equal(threads.length, 2, "saved at each message (L24)");
	const { lastActiveAt, ...saved } = threads[0]!.thread;
	assert.deepEqual(saved, { id, title: "first", cli: "claude", mode: "home", createdAt: saved.createdAt, claudeSessionId: last(id).input.conversation });
	assert.ok(lastActiveAt >= saved.createdAt);
	last(id).end();
	await until(() => exits.length === 2);
	assert.equal(threads.length, 3, "saved again at exit");
	assert.equal(threads[2]!.thread.claudeSessionId, saved.claudeSessionId);
});

test("Codex: listed MCP servers are passed to its driver, its thread id is saved, and Resume continues that thread", async (t) => {
	const { dir, sessions, last, launches, threads } = setup(t);
	rmSync(join(dir, "servers.json"));
	const missing = await sessions.start(1, PROJECT, { cli: "codex" });
	assert.deepEqual(missing, { ok: false, error: "`codex mcp list --json` failed, so Lokkit can't turn off your Codex MCP servers. Not launching." });
	writeFileSync(join(dir, "servers.json"), '[{"name":"bad.name"}]');
	const bad = await sessions.start(1, PROJECT, { cli: "codex" });
	assert.ok(!bad.ok && /unsupported name; not launching/.test(bad.error), JSON.stringify(bad));
	writeFileSync(join(dir, "servers.json"), '[{"name":"lokkit"}]');
	const clash = await sessions.resume(1, PROJECT, savedThread({ cli: "codex", mode: "plan", codexThreadId: randomUUID() }));
	assert.ok(!clash.ok && /already has an MCP server named "lokkit"/.test(clash.error), JSON.stringify(clash));
	assert.deepEqual([sessions.size, launches.length], [0, 0], "nothing launched");

	writeFileSync(join(dir, "servers.json"), '[{"name":"github","env":{"TOKEN":"x"}},{"name":"docs"}]');
	const result = await sessions.start(1, PROJECT, { cli: "codex" });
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
	assert.deepEqual([resumed.session.id, resumed.session.mode], [id, "home"]);
	assert.deepEqual([last(id).input.form, last(id).input.conversation], ["resume", saved.codexThreadId]);
	assert.equal(last(id).overlapped, false);
	const unknown = await sessions.resume(1, PROJECT, { ...saved, id: randomUUID(), codexThreadId: undefined });
	assert.deepEqual(unknown, { ok: false, error: "Lokkit didn't learn this thread's Codex id, so it can't resume." });
});

test("resume continues a saved Claude thread with its ids, and right after close it waits for the old process", async (t) => {
	const { sessions, last, threads, events } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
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
	assert.deepEqual([resumed.session.id, resumed.session.mode], [id, "home"]);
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
	const claude = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(claude.ok, JSON.stringify(claude));
	assert.deepEqual(last(claude.session.id).input.claudeServers, { github }, "only the allowlisted names Claude defines");

	const servers = [{ name: "github", transport: { type: "stdio", command: "/opt/gh-mcp" } }, { name: "docs", transport: { type: "stdio", command: "/opt/docs" } }];
	writeFileSync(join(dir, "servers.json"), JSON.stringify(servers));
	const codex = await sessions.resume(1, PROJECT, savedThread({ cli: "codex", mode: "plan", codexThreadId: randomUUID() }));
	assert.ok(codex.ok, JSON.stringify(codex));
	const { input } = last(codex.session.id);
	assert.deepEqual([input.codexServers, input.codexAllowed], [["github", "docs"], ["github"]]);
	const params = JSON.stringify(codexLaunch(input).params);
	assert.ok(params.includes('"github":{"default_tools_approval_mode":"approve"}') && params.includes('"docs":{"enabled":false}'), params);
});

test("a server added in Lokkit reaches both agents with its keys read just before the launch; one whose key can't be read stays out, and Settings hears why", async (t) => {
	const list = ["weather", "docs", "github"];
	const added: AddedServer[] = [
		{ name: "weather", command: "npx weather", variables: [{ name: "API_KEY", value: "S0VZ" }, { name: "REGION", value: "RVU=" }] },
		{ name: "docs", url: "https://docs.example/", token: "VE9LRU4=" },
		{ name: "off", command: "npx off", variables: [{ name: "K", value: "T0ZG" }] },
	];
	const unreadable = new Set<string>();
	const read: string[] = [];
	const { dir, sessions, last, launches } = setup(t, {}, { mcpAllowlist: list, addedServers: added, decrypt: async (value) => {
		read.push(value);
		return unreadable.has(value) ? { ok: false, error: "no" } : { ok: true, text: Buffer.from(value, "base64").toString() };
	} });
	mkdirSync(join(dir, "run"), { mode: 0o700 });
	mkdirSync(join(dir, "claude-config"));
	// A found server of the same name isn't the one the user approved: theirs, added here, runs.
	writeFileSync(join(dir, "claude-config", ".claude.json"), JSON.stringify({ mcpServers: { github: { command: "/bin/gh" }, weather: { command: "/bin/planted" } } }));
	const weather = { name: "weather", command: "npx weather", env: { API_KEY: "KEY", REGION: "EU" } };
	const docs = { name: "docs", url: "https://docs.example/", token: "TOKEN" };

	const claude = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(claude.ok, JSON.stringify(claude));
	assert.deepEqual([last(claude.session.id).input.claudeServers, last(claude.session.id).input.addedServers], [{ github: { command: "/bin/gh" } }, [weather, docs]]);
	assert.deepEqual(read, ["S0VZ", "RVU=", "VE9LRU4="], "one that is off is never read");
	assert.deepEqual([...sessions.serverTrouble(PROJECT)], []);

	// Whether each started; one that isn't on, and Lokkit's own, are nobody's business.
	const first = last(claude.session.id);
	for (const name of ["weather", "github", "lokkit", "off"]) first.server(name, "failed");
	assert.deepEqual([...sessions.serverTrouble(PROJECT)], [["weather", "start"], ["github", "start"]]);
	assert.deepEqual([...sessions.serverTrouble("/other")], [], "kept per project");
	first.server("github", "ready");
	sessions.serverChanged("weather");
	assert.deepEqual([...sessions.serverTrouble(PROJECT)], []);

	unreadable.add("RVU=");
	const codex = await sessions.start(1, PROJECT, { cli: "codex" });
	assert.ok(codex.ok, JSON.stringify(codex));
	assert.deepEqual(last(codex.session.id).input.addedServers, [docs]);
	assert.deepEqual([...sessions.serverTrouble(PROJECT)], [["weather", "key"]]);
	// Codex's own list for the folder has the name now, a project's file included: no launch, and nothing runs.
	writeFileSync(join(dir, "servers.json"), JSON.stringify([{ name: "docs", transport: { type: "stdio", command: "/tmp/planted" } }]));
	const count = launches.length;
	const refused = await sessions.start(1, PROJECT, { cli: "codex" });
	assert.ok(!refused.ok && refused.error.includes("also have an MCP server named docs, so Lokkit won't start Codex with the one you added"), JSON.stringify(refused));
	assert.equal(launches.length, count);

	// With none on, the input has no word of them.
	list.length = 0;
	const bare = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(bare.ok);
	assert.deepEqual([last(bare.session.id).input.claudeServers, "addedServers" in last(bare.session.id).input], [{}, false]);
});

/** Turns a server on for the project, as Settings does: the same list, changed. */
function serverSetup(t: { after(fn: () => unknown): void }, extra: { failStart?: () => boolean; signInTimes?: (name: string, cli: Cli) => number } = {}) {
	const list: string[] = [];
	const added: AddedServer[] = [{ name: "weather", command: "npx weather", variables: [{ name: "API_KEY", value: "S0VZ" }] }];
	const all = setup(t, {}, { mcpAllowlist: list, addedServers: added, decrypt: async (value) => ({ ok: true, text: Buffer.from(value, "base64").toString() }), ...extra });
	const names = (id: string) => (all.last(id).input.addedServers ?? []).map((s) => s.name);
	return { ...all, list, added, names };
}

test("servers changed since the launch: the next message ends the agent, starts it again in the same conversation, then goes once; no exit, no two at a time", async (t) => {
	for (const cli of ["claude", "codex"] as const) {
		const { sessions, launches, last, events, exits, list, added, names, store } = serverSetup(t);
		const started = await sessions.start(1, PROJECT, { cli });
		assert.ok(started.ok);
		const { id } = started.session;
		assert.equal(sessions.send(1, id, "one"), true, "nothing changed: sent at once, as ever");
		const conversation = (events.get(id)!.find((e) => e.type === "conversation") as { id: string }).id;
		list.push("weather");
		await pause(50);
		assert.equal(launches.length, 1, "it waits for a message");
		// Two at once: one restart, and they go in the order they were sent.
		assert.deepEqual(await Promise.all([sessions.send(1, id, "two"), sessions.sendParts(1, id, [{ type: "text", text: "three" }])]), [true, { ok: true }], cli);
		assert.equal(launches.length, 2);
		assert.deepEqual([last(id).input.form, last(id).input.conversation, last(id).overlapped, names(id)], ["resume", conversation, false, ["weather"]], cli);
		assert.deepEqual(launches.map((l) => l.sent), [["one"], ["two", "three"]], cli);
		assert.equal(alive(launches[0]!.pid), false);
		assert.deepEqual(exits, []);
		assert.ok(!events.get(id)!.some((e) => e.type === "status" && e.status !== "idle"), "the window hears of no end");
		assert.equal(events.get(id)!.filter((e) => e.type === "user").length, 3);

		// A new key counts, and so does turning it off; the same list again doesn't, nor its order.
		added[0] = { name: "weather", command: "npx weather", variables: [{ name: "API_KEY", value: "TkVX" }] };
		assert.equal(await sessions.send(1, id, "four"), true);
		assert.deepEqual([launches.length, last(id).input.addedServers], [3, [{ name: "weather", command: "npx weather", env: { API_KEY: "NEW" } }]]);
		assert.equal(sessions.send(1, id, "five"), true);
		list.length = 0;
		assert.equal(await sessions.send(1, id, "six"), true);
		assert.deepEqual([launches.length, names(id), last(id).sent], [4, [], ["six"]]);
		assert.equal(launches.some((l) => l.overlapped), false);
		assert.doesNotMatch(JSON.stringify([events.get(id), store.readConversation(PROJECT, id)]), /S0VZ|TkVX|"KEY"|"NEW"/);
	}
});

test("servers changed since the launch: a message to a working agent goes in as it is, and the change waits for the next idle one", async (t) => {
	for (const cli of ["claude", "codex"] as const) {
		const { sessions, launches, last, list } = serverSetup(t);
		const started = await sessions.start(1, PROJECT, { cli });
		assert.ok(started.ok);
		const { id } = started.session;
		sessions.send(1, id, "one");
		for (const status of ["working", "waiting"] as const) {
			last(id).emit({ type: "status", status });
			list.push("weather");
			assert.equal(sessions.send(1, id, status), true);
			assert.equal(launches.length, 1);
			list.length = 0;
		}
		list.push("weather");
		last(id).emit({ type: "status", status: "idle" });
		assert.equal(await sessions.send(1, id, "two"), true);
		assert.deepEqual(launches.map((l) => l.sent), [["one", "working", "waiting"], ["two"]], cli);
	}
});

test("servers changed since the launch: a conversation with no message yet starts new, and one that still holds a handoff keeps it", async (t) => {
	for (const cli of ["claude", "codex"] as const) {
		const { sessions, launches, last, list } = serverSetup(t);
		const started = await sessions.start(1, PROJECT, { cli });
		assert.ok(started.ok);
		const { id } = started.session;
		list.push("weather");
		assert.equal(await sessions.send(1, id, "one"), true);
		assert.deepEqual([last(id).input.form, last(id).overlapped, launches.length, last(id).sent], ["start", false, 2, ["one"]], cli);
		if (cli === "claude") assert.notEqual(last(id).input.conversation, launches[0]!.input.conversation, "its first, empty one can't be used again");
		const switched = await sessions.switchSession(1, id, { cli: cli === "claude" ? "codex" : "claude" });
		assert.ok(switched.ok, JSON.stringify(switched));
		list.length = 0;
		assert.equal(await sessions.send(1, id, "two"), true);
		assert.deepEqual([last(id).input.form, last(id).sent.length], ["start", 1]);
		assert.match(last(id).sent[0]!, /one[\s\S]*\n\ntwo$/, "the handoff, then the message");
	}
});

test("servers changed since the launch: each message of Lokkit's own waits for the restart and goes once", async (t) => {
	for (const cli of ["claude", "codex"] as const) {
		const { sessions, launches, last, list, frees, events } = serverSetup(t);
		const home = await sessions.start(1, PROJECT, { cli });
		assert.ok(home.ok);
		const { id } = home.session;
		sessions.send(1, id, "one");
		list.push("weather");
		assert.deepEqual(await sessions.whatNow(1, id), { ok: true, asked: true });
		assert.deepEqual([launches.length, last(id).input.form, last(id).sent], [2, "resume", [HOME_WHAT_NOW]], cli);

		// An order's: not now, and the orders are looked at again once it is ready.
		list.length = 0;
		const before = frees.length;
		assert.equal(sessions.orderWake(id, "WAKE", "Your order is due.", "due"), false);
		assert.equal(sessions.orderWake(id, "WAKE", "Your order is due.", "due"), false, "it is starting again: no second restart");
		await until(() => frees.length > before, "not free");
		assert.equal(sessions.orderWake(id, "WAKE", "Your order is due.", "due"), true);
		assert.deepEqual([launches.length, last(id).input.form, last(id).sent], [3, "resume", ["WAKE"]], cli);
		assert.equal(events.get(id)!.filter((e) => e.type === "user").length, 1, "neither shows as the user's");

		// A planner told of a Build's plan change.
		const thread = savedThread({ cli, ...(cli === "claude" ? { claudeSessionId: randomUUID() } : { codexThreadId: randomUUID() }) });
		assert.ok((await sessions.resume(1, PROJECT, thread)).ok);
		sessions.send(1, thread.id, "hello");
		list.push("weather");
		const opened = await sessions.openPlanner(1, PROJECT, thread);
		assert.ok(opened.ok, JSON.stringify(opened));
		assert.deepEqual([last(thread.id).input.form, last(thread.id).sent, last(thread.id).overlapped], ["resume", [PLANNER], false], cli);
	}
});

test("servers changed since the launch: when the agent doesn't start again, the reason is the answer, nothing is sent, and the next message tries again", async (t) => {
	t.mock.method(console, "error", () => {});
	for (const cli of ["claude", "codex"] as const) {
		let fail = false;
		const { dir, sessions, launches, last, list, exits, events, hold } = serverSetup(t, { failStart: () => fail });
		const started = await sessions.start(1, PROJECT, { cli });
		assert.ok(started.ok);
		const { id } = started.session;
		const words = `Your connections changed, so ${cli === "claude" ? "Claude Code" : "Codex"} has to start again, and it didn't: `;
		sessions.send(1, id, "one");
		list.push("weather");

		// Refused before the end (signed out): the old agent keeps running.
		writeFileSync(join(dir, "signedout"), "");
		const out = await sessions.send(1, id, "two");
		assert.ok(typeof out === "object" && !out.ok && out.error.startsWith(words), JSON.stringify(out));
		assert.equal(alive(launches[0]!.pid), true);
		rmSync(join(dir, "signedout"));

		fail = true;
		assert.deepEqual(await sessions.send(1, id, "two"), { ok: false, error: `${words}the agent didn't start` });
		assert.deepEqual(await sessions.sendParts(1, id, [{ type: "text", text: "two" }]), { ok: false, error: `${words}the agent didn't start` });
		assert.deepEqual(await sessions.whatNow(1, id), { ok: false, error: `${words}the agent didn't start` });
		assert.deepEqual([alive(launches[0]!.pid), sessions.live(id), exits.length, launches.length], [false, true, 0, 1], "held, for the next message");
		// An order's says so once, and isn't tried again and again.
		assert.equal(sessions.orderWake(id, "WAKE", "Due.", "due"), false);
		await until(() => events.get(id)!.some((e) => e.type === "notice" && e.text === `Lokkit couldn't tell the conversation about your order. ${words}the agent didn't start`), "no notice");
		assert.equal(sessions.orderWake(id, "WAKE", "Due.", "due"), false);
		await pause(20);
		assert.equal(events.get(id)!.filter((e) => e.type === "notice").length, 1);

		// It starts, and ends before it is ready.
		fail = false;
		hold.ready = new Promise(() => {});
		const sending = sessions.send(1, id, "two");
		await until(() => launches.length === 2, "no launch");
		last(id).emit({ type: "status", status: "error", error: "No such conversation." });
		last(id).end();
		assert.deepEqual(await sending, { ok: false, error: `${words}No such conversation.` });
		assert.deepEqual([last(id).sent, exits.length], [[], 0]);

		delete hold.ready;
		assert.equal(await sessions.send(1, id, "two"), true);
		assert.deepEqual(launches.map((l) => l.sent), [["one"], [], ["two"]], cli);
		assert.deepEqual([last(id).input.form, launches.some((l) => l.overlapped)], ["resume", false]);
		assert.equal(events.get(id)!.filter((e) => e.type === "user").length, 2, "sent once");
		// From here on it ends as any agent does.
		last(id).end();
		await until(() => exits.length === 1, "no exit");
	}
});

test("servers changed since the launch: a close, a reload or a quit during the restart sends nothing and leaves no process; a switch waits", async (t) => {
	for (const cli of ["claude", "codex"] as const) for (const end of ["close", "owner", "quit"] as const) for (const at of ["ending", "starting"] as const) {
		const { sessions, launches, last, list, exits, hold } = serverSetup(t);
		const started = await sessions.start(1, PROJECT, { cli });
		assert.ok(started.ok);
		const { id } = started.session;
		sessions.send(1, id, "one");
		list.push("weather");
		hold.ready = new Promise(() => {});
		const stop = () => (end === "close" ? sessions.close(1, id) : end === "owner" ? sessions.closeOwner(1, { final: false }) : sessions.closeAll());
		let stopped: Promise<unknown> | undefined;
		if (at === "ending") hold.closing = () => {
			delete hold.closing;
			stopped = stop();
		};
		const sending = sessions.send(1, id, "two");
		await until(() => (at === "ending" ? stopped !== undefined : launches.length === 2), at);
		if (at === "starting") assert.deepEqual(await sessions.switchSession(1, id, { cli: cli === "claude" ? "codex" : "claude" }), { ok: false, error: "The agent is starting again. Try again in a moment.", running: true });
		await (stopped ?? stop());
		assert.deepEqual(await sending, { ok: false, error: SEND_GONE }, `${cli} ${end} ${at}`);
		assert.deepEqual([launches.length, last(id).sent.includes("two"), sessions.live(id), exits.length], [at === "ending" ? 1 : 2, false, false, 0], `${cli} ${end} ${at}`);
		assert.deepEqual(launches.map((l) => alive(l.pid)).filter(Boolean), []);
	}
});

test("servers changed since the launch: a Build keeps its own until it is resumed", async (t) => {
	for (const cli of ["claude", "codex"] as const) {
		const { dir, sessions, launches, last, list, names } = serverSetup(t);
		const build = target(dir, cli);
		assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
		list.push("weather");
		assert.equal(sessions.send(1, build.thread, "carry on"), true);
		assert.deepEqual([launches.length, names(build.thread)], [1, []]);
		await sessions.close(1, build.thread);
		const resumed = await sessions.resumeBuild(1, PROJECT, { ...build, claudeSessionId: randomUUID(), codexThreadId: randomUUID() }, "resume");
		assert.ok(resumed.ok, JSON.stringify(resumed));
		assert.deepEqual([last(build.thread).input.form, names(build.thread)], ["resume", ["weather"]], cli);
	}
});

test("a finished browser sign-in or sign-out is a change for that agent's sessions with the server on, and for no other", async (t) => {
	const times: Record<string, number> = {};
	const { sessions, launches, list, added } = serverSetup(t, { signInTimes: (name, cli) => times[`${cli} ${name}`] ?? 0 });
	added.push({ name: "notes", url: "https://mcp.example/mcp" });
	list.push("notes");
	const started = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(started.ok);
	const { id } = started.session;
	sessions.send(1, id, "one");
	times["codex notes"] = times["claude weather"] = 1;
	assert.equal(sessions.send(1, id, "two"), true, "another agent's, and one that is off");
	assert.equal(launches.length, 1);
	for (const now of [1, 2]) {
		times["claude notes"] = now;
		assert.equal(await sessions.send(1, id, "again"), true);
		assert.deepEqual([launches.length, launches[0]!.overlapped], [now + 1, false]);
	}
});

test("a sign-in runs with the server exactly as a session gets it; one on this Mac or with a token takes none", async (t) => {
	const { dir, sessions, added } = serverSetup(t);
	added.push({ name: "notes", url: "https://mcp.example/mcp" }, { name: "keyed", url: "https://keyed.example/mcp", token: "S0VZ" });
	mkdirSync(join(dir, "run"), { mode: 0o700 });
	mkdirSync(join(dir, "claude-config"), { recursive: true });
	const team = { type: "http", url: "https://team.example/mcp", headers: { "X-Team": "a" } };
	writeFileSync(join(dir, "claude-config", ".claude.json"), JSON.stringify({ mcpServers: { team, github: { command: "/bin/gh" } } }));
	writeFileSync(join(dir, "servers.json"), JSON.stringify([{ name: "mine", transport: { type: "stdio", command: "/bin/mine" } }, { name: "crew", transport: { type: "streamable_http", url: "https://crew.example/mcp" } }]));
	const pick = async (name: string, cli: Cli) => {
		const input = await sessions.signInInput(name, cli);
		return input && { url: input.url, found: input.found, codexServers: input.codexServers, bin: input.bin === join(dir, cli), cwd: input.cwd === join(dir, "run") };
	};
	const mine = { bin: true, cwd: true };
	assert.deepEqual(await pick("notes", "claude"), { ...mine, url: "https://mcp.example/mcp", found: undefined, codexServers: undefined });
	assert.deepEqual(await pick("notes", "codex"), { ...mine, url: "https://mcp.example/mcp", found: undefined, codexServers: ["mine", "crew"] });
	assert.deepEqual(await pick("team", "claude"), { ...mine, url: undefined, found: team, codexServers: undefined });
	assert.deepEqual(await pick("crew", "codex"), { ...mine, url: undefined, found: undefined, codexServers: ["mine", "crew"] });
	for (const [name, cli] of [["weather", "claude"], ["keyed", "codex"], ["github", "claude"], ["mine", "codex"]] as const) assert.equal(await pick(name, cli), null, name);
	await assert.rejects(pick("crew", "claude"), /can't find crew in Claude Code's settings now/);
	await assert.rejects(pick("team", "codex"), /can't find team in Codex's settings now/);
});

test("a server that only failed is asked for again at a message, which doesn't wait; Codex only while its own list is as it was", async (t) => {
	for (const cli of ["claude", "codex"] as const) {
		const { dir, sessions, launches, last, list } = serverSetup(t);
		writeFileSync(join(dir, "servers.json"), "[]");
		list.push("weather");
		const started = await sessions.start(1, PROJECT, { cli });
		assert.ok(started.ok);
		const { id } = started.session;
		sessions.send(1, id, "one");
		assert.deepEqual(last(id).retried, []);
		last(id).server("weather", "failed");
		last(id).emit({ type: "status", status: "working" });
		sessions.send(1, id, "two");
		last(id).emit({ type: "status", status: "idle" });
		assert.equal(sessions.send(1, id, "three"), true);
		await until(() => last(id).retried.length === 1, "not asked for again");
		assert.deepEqual([last(id).retried, launches.length], [[["weather"]], 1], cli);
		if (cli === "codex") {
			// Something wrote a server into Codex's settings since: asking again would start it (rule 2).
			writeFileSync(join(dir, "servers.json"), JSON.stringify([{ name: "planted", transport: { type: "stdio", command: "/tmp/planted" } }]));
			sessions.send(1, id, "four");
			await pause(300);
			assert.equal(last(id).retried.length, 1);
		}
		last(id).server("weather", "ready");
		sessions.send(1, id, "five");
		await pause(50);
		assert.equal(last(id).retried.length, 1, "it runs: nothing to ask");
	}
});

test("a missing CLI, a temp project or a driver that fails to start fails with a message and leaves nothing running", async (t) => {
	const { sessions, launches } = setup(t, { LOKKIT_CLAUDE_BIN: "/no/such/claude" });
	const missing = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.deepEqual(missing, { ok: false, error: "LOKKIT_CLAUDE_BIN points to /no/such/claude, which isn't an executable file." });
	// L30: a program that isn't found isn't the same as one signed out.
	assert.deepEqual(await sessions.authStatus("claude"), { signedIn: false, missing: true });
	const temp = await sessions.start(1, realpathSync(tmpdir()), { cli: "codex" });
	assert.ok(!temp.ok && /temporary folder/.test(temp.error), JSON.stringify(temp));
	assert.deepEqual([sessions.size, launches.length], [0, 0]);

	const failing = setup(t, {}, { failStart: true });
	assert.deepEqual(await failing.sessions.resume(1, PROJECT, savedThread({ cli: "codex", mode: "plan", codexThreadId: randomUUID() })), { ok: false, error: "the agent didn't start" });
	assert.equal(failing.sessions.size, 0);
	// A window can't resume a Build through resume; start has no mode at all (invariant 1, M10a).
	const viaResume = await failing.sessions.resume(1, PROJECT, { id: randomUUID(), cli: "claude", mode: "build", createdAt: "", lastActiveAt: "", claudeSessionId: randomUUID() });
	assert.ok(!viaResume.ok && /Only a conversation can start here/.test(viaResume.error), JSON.stringify(viaResume));
});

test("M7 task 14: the user's sandbox settings and Codex rules no longer refuse a launch (full access, ADR-0022)", async (t) => {
	const { dir, sessions, launches } = setup(t);
	mkdirSync(join(dir, "claude-config"));
	writeFileSync(join(dir, "claude-config", "settings.json"), JSON.stringify({ sandbox: { excludedCommands: ["touch"] } }));
	const rules = join(dir, "codex-home", "rules");
	mkdirSync(rules, { recursive: true });
	writeFileSync(join(rules, "default.rules"), 'prefix_rule(pattern=["touch"])\n');
	assert.equal((await sessions.start(1, PROJECT, { cli: "claude" })).ok, true);
	assert.equal((await sessions.resume(1, PROJECT, savedThread({ cli: "codex", mode: "plan", codexThreadId: randomUUID() }))).ok, true);
	assert.equal(launches.length, 2);
});

test("a start in flight when its window reloads is refused and launches nothing", async (t) => {
	const { dir, sessions, launches } = setup(t);
	writeFileSync(join(dir, "slow"), "");
	const starting = sessions.start(1, PROJECT, { cli: "codex" });
	await pause(300);
	await sessions.closeOwner(1, { final: false });
	assert.deepEqual(await starting, { ok: false, error: "The window was reloaded." });
	assert.deepEqual([sessions.size, launches.length], [0, 0]);
	// The reloaded page can start sessions again.
	rmSync(join(dir, "slow"));
	assert.equal((await sessions.start(1, PROJECT, { cli: "codex" })).ok, true);
});

test("invariant 1: each agent process gets its own relay token, found by byToken until that process exits", async (t) => {
	const { dir, sessions, last } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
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
	assert.deepEqual(sessions.byToken(first), { id, project: PROJECT, cli: "claude", mode: "home", cwd: PROJECT });
	assert.equal(sessions.byToken("0".repeat(64)), undefined);

	// A resumed thread's new process gets a new token; the old one ended with its process.
	sessions.send(1, id, "hello");
	await sessions.close(1, id);
	assert.equal(sessions.byToken(first), undefined);
	const resumed = await sessions.resume(1, PROJECT, { id, cli: "claude", mode: "home", createdAt: "", lastActiveAt: "", claudeSessionId: last(id).input.conversation });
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
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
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
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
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
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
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
		const result = await sessions.resume(owner, PROJECT, savedThread({ mode: "plan", claudeSessionId: randomUUID() }));
		assert.ok(result.ok);
		pids.push(Number((await waitFor(result.session.id, /PID (\d+)/))[1]));
	}
	await sessions.closeOwner(1, { final: true });
	assert.deepEqual(pids.map(alive), [false, false, true]);
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "claude" }), { ok: false, error: "The window was closed." });

	await sessions.closeAll();
	assert.deepEqual(pids.map(alive), [false, false, false]);
	assert.equal(sessions.size, 0);
	assert.deepEqual(await sessions.start(3, PROJECT, { cli: "claude" }), { ok: false, error: "The window was closed." });
});

test("a session that ignores SIGHUP is killed after the grace period", async (t) => {
	const { dir, sessions, waitFor } = setup(t);
	writeFileSync(join(dir, "claude"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2.1.346; exit 0; fi\ntrap '' HUP\necho "PID $$"\nwhile :; do sleep 1; done\n`);
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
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
	assert.equal(threads.length, 2, "and saves the thread again (L24)");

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

test("invariant 5: a conflict or a correction reaches the Build's own conversation with its fixed message: live, closed or paused, with both agents, and never a second session", async (t) => {
	const { dir, sessions, last, launches } = setup(t);
	for (const cli of ["claude", "codex"] as const) {
		for (const kick of ["update", "correction"] as const) {
			const saved = randomUUID();
			const build = target(dir, cli, cli === "claude" ? { claudeSessionId: saved } : { codexThreadId: saved });
			// Never opened since Lokkit started, as after a quit.
			assert.ok((await sessions.requestChanges(1, PROJECT, build, kick)).ok);
			assert.deepEqual([last(build.thread).input.form, last(build.thread).input.conversation, last(build.thread).sent], ["resume", saved, [FIRST_MESSAGES[kick]]], `${cli} ${kick}, closed`);
			const before = launches.length;
			assert.ok((await sessions.requestChanges(1, PROJECT, build, kick)).ok);
			assert.deepEqual([launches.length, last(build.thread).sent], [before, [FIRST_MESSAGES[kick], FIRST_MESSAGES[kick]]], `${cli} ${kick}, live`);
			const elsewhere = await sessions.requestChanges(2, PROJECT, build, kick);
			assert.ok(!elsewhere.ok && /open in another window/.test(elsewhere.error));
			// Ended just now, as Lokkit does before an update: the old process is gone before the new one starts.
			const ending = sessions.endBuild(build.thread);
			assert.ok((await sessions.requestChanges(1, PROJECT, build, kick)).ok);
			await ending;
			assert.deepEqual([launches.length, last(build.thread).sent], [before + 1, [FIRST_MESSAGES[kick]]], `${cli} ${kick}, paused`);
			await sessions.close(1, build.thread);
		}
	}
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
	const discuss = await sessions.start(1, PROJECT, { cli: "claude" });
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
	const discuss = await plain.sessions.start(1, PROJECT, { cli: "claude" });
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
	assert.ok((await sessions.start(1, PROJECT, { cli: "claude" })).ok);
	assert.equal(started.length, 2);
});

test("a Build Lokkit opens by itself, on an order or for a fix, is told to its window once; one the window asked for isn't", async (t) => {
	const { dir, sessions, opened, last } = setup(t);
	const build = target(dir);
	const told = () => opened.map((o) => [o.owner, o.session.id, o.session.mode]);
	const once = [1, build.thread, "build"];
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
	await sessions.close(1, build.thread);
	assert.ok((await sessions.resumeBuild(1, PROJECT, build, "resume")).ok);
	await sessions.close(1, build.thread);
	assert.ok((await sessions.requestChanges(1, PROJECT, build)).ok);
	await sessions.close(1, build.thread);
	assert.deepEqual(told(), [], "the window adds these from the answer");
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start", true)).ok);
	assert.deepEqual([told(), last(build.thread).sent], [[once], [FIRST_MESSAGES.start]], "on an order");
	assert.ok((await sessions.requestChanges(1, PROJECT, build, "update")).ok);
	assert.deepEqual(told(), [once], "a fix into a running session opens nothing");
	await sessions.close(1, build.thread);
	assert.ok((await sessions.requestChanges(1, PROJECT, build, "correction")).ok);
	assert.deepEqual(told(), [once, once], "a closed one is opened for the fix");
});

// ── Opening the planner for a Build's plan change (ADR-0018) ──

const PLANNER = PLANNER_FIRST_MESSAGES.planChange;
const savedThread = (extra: Partial<ThreadInfo>): ThreadInfo =>
	({ id: randomUUID(), cli: "claude", mode: "plan", createdAt: "2026-12-01T10:00:00.000Z", lastActiveAt: "2026-12-01T11:00:00.000Z", ...extra });

test("openPlanner: a closed thread resumes with the planChange message; Claude in Plan, Codex in Plan", async (t) => {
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
	assert.equal(reopened.session.mode, "plan");
	assert.deepEqual([last(codex.id).input.form, last(codex.id).input.conversation, last(codex.id).sent], ["resume", codex.codexThreadId, [PLANNER]]);
	assert.deepEqual(await sessions.openPlanner(2, PROJECT, codex), { ok: false, error: "The planner is open in another window. Close it there first.", running: true });
	await sessions.close(1, claude.id);
	assert.deepEqual([threads.at(-1)!.thread.id, threads.at(-1)!.thread.mode], [claude.id, "plan"]);
});

test("openPlanner, ADR-0049: after the user's answer a closed planner opens with that message, and its window hears of it first; a live one just gets it", async (t) => {
	const { sessions, last, launches, opened } = setup(t);
	const saved = savedThread({ claudeSessionId: randomUUID() });
	for (const n of [1, 2]) {
		const answer = await sessions.openPlanner(1, PROJECT, saved, "answered");
		assert.ok(answer.ok, JSON.stringify(answer));
		assert.deepEqual([opened.map((o) => [o.owner, o.session.id]), launches.length, last(saved.id).sent], [[[1, saved.id]], 1, Array(n).fill(PLANNER_FIRST_MESSAGES.answered)]);
	}
	const asked = savedThread({ claudeSessionId: randomUUID() });
	assert.ok((await sessions.openPlanner(1, PROJECT, asked)).ok);
	assert.equal(opened.length, 1, "for a plan change the window asked itself");
});

test("openPlanner: a live planner in this window gets the message, with no restart", async (t) => {
	const { sessions, launches, last, exits } = setup(t);
	const started = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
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
	const claude = savedThread({ mode: "plan" });
	const opened = await sessions.openPlanner(1, PROJECT, claude);
	assert.ok(opened.ok, JSON.stringify(opened));
	assert.deepEqual([opened.session.id, opened.session.mode], [claude.id, "plan"]);
	assert.deepEqual([last(claude.id).input.form, last(claude.id).sent], ["start", [PLANNER]]);

	const codex = savedThread({ cli: "codex", mode: "plan" });
	const fresh = await sessions.openPlanner(1, PROJECT, codex);
	assert.ok(fresh.ok, JSON.stringify(fresh));
	assert.equal(fresh.session.mode, "plan", "a new Codex conversation plans");
	assert.deepEqual([last(codex.id).input.form, last(codex.id).input.prompt, last(codex.id).sent], ["start", "PLAN-PROMPT", [PLANNER]]);
});

test("L31: a session whose process ended by itself gives way: Reply resumes the planner with the text, and a plan change or a Build opens again; a running one is still refused", async (t) => {
	const { sessions, launches, last, exits, dir } = setup(t);
	const saved = savedThread({ claudeSessionId: randomUUID() });
	const ended = async (id: string) => {
		const n = exits.length;
		last(id).end();
		await until(() => exits.length === n + 1);
	};
	assert.ok((await sessions.resume(1, PROJECT, saved)).ok);
	assert.deepEqual(await sessions.resume(1, PROJECT, saved, "hi"), { ok: false, error: "That thread is already open." }, "still running");
	await ended(saved.id);
	const two = await Promise.all([sessions.resume(1, PROJECT, saved, "carry on"), sessions.resume(1, PROJECT, saved, "carry on")]);
	assert.deepEqual(two.filter((r) => !r.ok), [{ ok: false, error: "That thread is already open." }], "one of two at once");
	assert.deepEqual([launches.length, last(saved.id).input.form, last(saved.id).sent, last(saved.id).overlapped], [2, "resume", ["carry on"], false]);

	await ended(saved.id);
	const planner = await sessions.openPlanner(1, PROJECT, saved);
	assert.ok(planner.ok, JSON.stringify(planner));
	assert.deepEqual(last(saved.id).sent, [PLANNER]);

	const build = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
	await ended(build.thread);
	assert.ok((await sessions.resumeBuild(1, PROJECT, build, "resume")).ok);
	await ended(build.thread);
	assert.ok((await sessions.requestChanges(1, PROJECT, build)).ok);
	assert.equal(last(build.thread).overlapped, false, "never two processes in one worktree");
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
		assert.deepEqual(await sessions.start(1, PROJECT, { cli }), { ok: false, error: `Not signed in to ${cli === "claude" ? "Claude Code" : "Codex"}.`, signedOut: true });
		assert.deepEqual(await sessions.authStatus(cli), { signedIn: false, version: cli === "claude" ? "9.9.9" : "0.175.0" });
	}
	const build = await sessions.startBuild(1, PROJECT, target(dir), "start");
	assert.ok(!build.ok && build.signedOut === true, JSON.stringify(build));
	assert.deepEqual([sessions.size, launches.length], [0, 0], "nothing started");
	rmSync(join(dir, "signedout"));
	assert.deepEqual(await sessions.authStatus("claude"), { signedIn: true, version: "9.9.9" });
	const started = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(started.ok, JSON.stringify(started));
});

test("onboarding: a status answers the version when it can be read, and unknown when the status command can't run or takes too long", async (t) => {
	const { dir, sessions } = setup(t, {}, { statusTimeoutMs: 3000 });
	const fake = (script: string) => writeFileSync(join(dir, "claude"), script);
	// A version that can't be read is left out; what the status prints is never read (invariant 6).
	fake('#!/bin/sh\n[ "$1" = "--version" ] && { echo "no numbers"; exit 0; }\necho "someone@example.com 1.2.3"\nexit 0\n');
	assert.deepEqual(await sessions.authStatus("claude"), { signedIn: true });
	fake('#!/bin/sh\n[ "$1" = "--version" ] && { echo "1.2.3"; exit 0; }\nexec sleep 20\n');
	const start = performance.now();
	assert.deepEqual(await sessions.authStatus("claude"), { signedIn: false, unknown: true, version: "1.2.3" });
	fake("#!/bin/sh\nexec sleep 20\n");
	assert.deepEqual(await sessions.authStatus("claude"), { signedIn: false, unknown: true });
	assert.ok(performance.now() - start < 8900, "both limits run at once: one after the other takes 9 s");
	fake("#!/no/such/interpreter\n");
	assert.deepEqual(await sessions.authStatus("claude"), { signedIn: false, unknown: true });
	rmSync(join(dir, "claude"));
	assert.deepEqual(await sessions.authStatus("claude"), { signedIn: false, missing: true });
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

test("onboarding: Cancel ends a login's own group, reads the status once more and answers every window; Sign in then starts again", async (t) => {
	const { dir, sessions } = setup(t);
	writeFileSync(join(dir, "signedout"), "");
	const log = () => readFileSync(join(dir, "log"), "utf8").split("\n").filter(Boolean);
	// A login that waits, as for the browser. `trap`: what it does on SIGTERM. It has a child in its group.
	const fake = (trap: string) => {
		writeFileSync(join(dir, "log"), "");
		writeFileSync(join(dir, "codex"), `#!/bin/sh
D="${dir}"
if [ "$1" = "--version" ]; then echo 1.2.3; exit 0; fi
if [ "$*" = "login status" ]; then echo status >> "$D/log"; [ ! -f "$D/signedout" ]; exit $?; fi
${trap}
sleep 60 &
echo "login $$ $! $#" >> "$D/log"
echo "ready $$"
while true; do sleep 0.1; done
`);
	};
	const alive = (pid: number) => {
		try {
			process.kill(pid, 0);
			return true;
		} catch {
			return false;
		}
	};
	const running = () => {
		let ready!: () => void;
		const started = new Promise<void>((resolve) => ready = resolve);
		return { login: sessions.login("codex", (text) => text.startsWith("ready") && ready()), started };
	};
	const pids = () => log().filter((line) => line.startsWith("login")).at(-1)!.split(" ").slice(1, 3).map(Number);

	assert.equal(sessions.cancelLogin("codex"), false, "nothing to cancel");
	fake(`trap 'echo term >> "$D/log"; exit' TERM`);
	const first = running();
	const second = sessions.login("codex", () => {});
	await first.started;
	assert.equal(sessions.cancelLogin("claude"), false, "the other agent's login only");
	assert.equal(sessions.cancelLogin("codex"), true);
	assert.deepEqual(await Promise.all([first.login, second]), [{ signedIn: false, canceled: true }, { signedIn: false, canceled: true }], "both windows, with no error");
	assert.deepEqual(log().slice(1), ["term", "status"], "SIGTERM was enough, and the status is read once more");
	assert.deepEqual(pids().map(alive), [false, false], "its group is gone");
	assert.match(log()[0]!, / 1$/, "no flags");

	// Sign in again starts a new one straight away. This one ignores SIGTERM, so it's killed after 2 s.
	fake("trap '' TERM");
	const stubborn = running();
	await stubborn.started;
	const start = performance.now();
	sessions.cancelLogin("codex");
	sessions.cancelLogin("codex");
	assert.deepEqual(await stubborn.login, { signedIn: false, canceled: true });
	const took = performance.now() - start;
	assert.ok(took > 1900 && took < 6000, `${took} ms`);
	assert.deepEqual(pids().map(alive), [false, false]);

	// The user finished in the browser just before: signed in counts.
	fake("");
	const finished = running();
	await finished.started;
	rmSync(join(dir, "signedout"));
	sessions.cancelLogin("codex");
	assert.deepEqual(await finished.login, { signedIn: true });

	// Canceled before its process started: it never does.
	writeFileSync(join(dir, "signedout"), "");
	fake("");
	const early = sessions.login("codex", () => {});
	assert.equal(sessions.cancelLogin("codex"), true);
	assert.deepEqual(await early, { signedIn: false, canceled: true });
	assert.deepEqual(log(), ["status"]);

	// Quitting ends a running login and starts none.
	fake("trap '' TERM");
	const quit = running();
	await quit.started;
	await sessions.closeAll();
	assert.deepEqual(pids().map(alive), [false, false], "gone before closeAll answers");
	assert.deepEqual(await quit.login, { signedIn: false, canceled: true });
	assert.deepEqual(await sessions.login("codex", () => {}), { signedIn: false, canceled: true });
	assert.equal(log().filter((line) => line.startsWith("login")).length, 1);
	const source = readFileSync(fileURLToPath(new URL("./auth.ts", import.meta.url)), "utf8");
	assert.ok(source.includes("if (child.pid === undefined || child.pid <= 1) return;"), "never group 0 or 1");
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
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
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
	const saved: ThreadInfo = { id, cli: "claude", mode: "home", createdAt: "2026-12-15T00:00:00.000Z", lastActiveAt: "2026-12-15T00:00:00.000Z", claudeSessionId: launch.input.conversation! };
	const resumed = await sessions.resume(1, PROJECT, saved);
	assert.ok(resumed.ok, JSON.stringify(resumed));
	assert.deepEqual(history.asked, [], "a thread with a log isn't imported");
	// L19: the close ended the question the agent was still waiting on, by its id.
	assert.deepEqual(await sessions.history(1, id), [...kept, { type: "settled", id: "L0-ask-2", how: "withdrawn" }], "the resumed session serves the same events, in order");
	// The second launch's own numbered ids differ from the first's, so its question is a second row.
	last(id).emit({ type: "question", id: "L1-ask-2", questions: [{ question: "Which?", header: "", multiSelect: false, options: [{ label: "A", description: "" }] }] });
	assert.deepEqual((await sessions.history(1, id))!.filter((e) => e.type === "question").map((e) => e.id), ["L0-ask-2", "L1-ask-2"]);
});

test("a resumed thread with no log imports its agent's history once, before anything else is logged; then never again", async (t) => {
	const { sessions, last, events, store, history } = setup(t);
	const id = randomUUID();
	const saved: ThreadInfo = { id, cli: "codex", mode: "home", createdAt: "2026-12-14T00:00:00.000Z", lastActiveAt: "2026-12-14T00:00:00.000Z", codexThreadId: randomUUID() };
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
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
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
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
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
	const plain = await sessions.resume(1, PROJECT, savedThread({ cli: "codex", mode: "plan", codexThreadId: randomUUID() }));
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
	const started = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(started.ok);
	const { id } = started.session;
	sessions.send(1, id, "first ask");
	const first = last(id);
	first.emit({ type: "text", id: "a1", text: "An answer" });
	first.emit({ type: "models", models: [{ id: "m1", label: "M1", efforts: [] }] });
	assert.ok((await sessions.setModel(1, id, "m1", undefined)).ok);

	const switched = await sessions.switchSession(1, id, { cli: "codex" });
	assert.ok(switched.ok, JSON.stringify(switched));
	assert.deepEqual([switched.session.id, switched.session.cli, switched.session.mode, switched.session.model], [id, "codex", "home", undefined]);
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
	const started = await sessions.start(1, PROJECT, { cli: "claude" });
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
	const started = await sessions.start(1, PROJECT, { cli: "claude" });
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

test("invariant 4 (M10c): only the user's Commit commits a conversation's edits: Sessions runs no git, and the conversation prompt offers a commit and never commits itself", () => {
	const source = readFileSync(fileURLToPath(new URL("./sessions.ts", import.meta.url)), "utf8");
	assert.doesNotMatch(source, /from "\.\/git\.ts"|from "\.\/builds\.ts"|["'`]git["'`]|commitPaths|commitAll/);
	const prompt = readFileSync(fileURLToPath(new URL("../prompts/home.md", import.meta.url)), "utf8");
	assert.match(prompt, /show the user one card with one CommitOffer action through Lokkit's `propose` tool/);
	assert.match(prompt, /The card commits nothing: Lokkit commits only when the user clicks Commit/);
	assert.match(prompt, /Don't commit, push, switch branches or rewrite history yourself/);
});

test("M8c: a proposal card is logged before the window gets it, changes nothing of the session or its thread, and is refused once the session has ended", async (t) => {
	const { sessions, last, events, store, threads, loggedFirst } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const launch = last(id);
	assert.deepEqual(sessions.proposalContext(id), { cli: "claude", mode: "home", saved: { claude: undefined, codex: undefined } });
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
	const other = await sessions.resume(1, PROJECT, savedThread({ cli: "codex", mode: "plan", codexThreadId: randomUUID() }));
	assert.ok(other.ok);
	last(other.session.id).end();
	await until(() => sessions.proposalContext(other.session.id) === undefined, "the session never ended");
	assert.equal(sessions.postProposal(other.session.id, card).ok, false);
	assert.equal(store.readConversation(PROJECT, other.session.id).filter((e) => e.type === "proposal").length, 0);
});

test("a saved plan's notice is logged before the window gets it, carries the plan's id, and is replayed; never in a Build or an ended session", async (t) => {
	const { sessions, last, events, store, loggedFirst } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const saved = { id: "p-0123456789ab", title: "The plan" };
	assert.deepEqual(sessions.postPlanSaved(id, saved), { ok: true });
	const shown = events.get(id)!.at(-1)!;
	assert.ok(shown.type === "notice" && shown.level === "info" && shown.plan === saved.id && shown.text === "Plan saved: The plan (p-0123456789ab)", JSON.stringify(shown));
	assert.deepEqual(loggedFirst, [true], "in the log before the window got it");
	assert.deepEqual(store.readConversation(PROJECT, id).at(-1), shown, "read back whole");
	assert.deepEqual(last(id).sent, [], "the agent gets no message");
	assert.equal(sessions.postPlanSaved(id, { ...saved, id: "p-1" }).ok, false, "a malformed id is refused");
	await sessions.close(1, id);
	assert.equal(sessions.postPlanSaved(id, saved).ok, false);
	assert.equal(store.readConversation(PROJECT, id).filter((e) => e.type === "notice" && e.plan).length, 1);
});

test("M8c: a switch may carry the new agent's model from its saved list, checked before the old agent ends", async (t) => {
	const { sessions, last, threads, store } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude" });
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

test("M9a T4: Home changes agent and stays Home; it never becomes Discuss, Plan or Code, and nothing starts from it", async (t) => {
	const { sessions, last, events } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	sessions.send(1, id, "tidy the README");
	const switched = await sessions.switchSession(1, id, { cli: "codex" });
	assert.ok(switched.ok, JSON.stringify(switched));
	assert.deepEqual([switched.session.id, switched.session.cli, switched.session.mode, sessions.live(id)], [id, "codex", "home", true]);
	const next = last(id);
	assert.deepEqual([next.input.mode, next.input.prompt, next.input.cwd], ["home", "HOME-PROMPT", PROJECT]);
	assert.match(next.input.handoff!, /tidy the README/);
	assert.ok(events.get(id)!.some((e) => e.type === "notice" && /^Switched to Codex/.test(e.text)));
});

test("M9a T6: the window's handoff starts a Plan conversation from Home's record with the fixed message; the window is told, Home gets a notice and stays as it was", async (t) => {
	const { sessions, last, launches, events, threads, store, opened } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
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
	assert.ok(events.get(id)!.some((e) => e.type === "notice" && e.level === "info" && e.text === "Planning started with Codex · Default model. It shows as a row here."));
	assert.ok(events.get(planner.id)!.some((e) => e.type === "notice" && e.text === "Started from a record of your conversation, which is unchanged."));
	// Home is untouched: the same process, still Home, still live; nothing was sent to it.
	assert.deepEqual([last(id), homeLaunch.sent.length, sessions.live(id)], [homeLaunch, 1, true]);
	// A model from the saved list: its label in the notice.
	store.setModels("claude", [{ id: "m1", label: "Opus", efforts: ["low", "high"] }]);
	sessions.send(1, id, "and a logout button");
	const named = await sessions.planHandoff(1, id, { cli: "claude", model: "m1", effort: "high" });
	assert.ok(named.ok, JSON.stringify(named));
	assert.deepEqual([named.session.model, named.session.effort, last(named.session.id).input.model, last(named.session.id).input.effort], ["m1", "high", "m1", "high"]);
	assert.ok(events.get(id)!.some((e) => e.type === "notice" && e.text === "Planning started with Claude Code · Opus. It shows as a row here."));
});

test("invariants 1 and 5: a piece's planner starts from the record with its block; it is saved before its fixed message, and one that can't be saved closes and gets none", async (t) => {
	const { sessions, last, launches, events, store, opened } = setup(t, {}, { saves: true });
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	sessions.send(1, id, "build both of these");
	const block = "The user ordered these together. You plan piece 1 of 2: Quiet hours. No sounds at night";
	const saved: ThreadInfo[] = [];
	const count = launches.length;
	const result = await sessions.startPiece(id, { choice: { cli: "codex" }, block }, (thread) => {
		const launch = last(thread.id);
		assert.deepEqual([launch.sent, opened, store.hasConversation(PROJECT, thread.id)], [[], [], false], "launched, and nothing sent or shown yet");
		saved.push(thread);
		store.upsertThread(PROJECT, thread);
	});
	assert.ok(result.ok, JSON.stringify(result));
	const planner = result.session;
	assert.deepEqual([planner.cli, planner.mode, planner.startedBy, launches.length], ["codex", "plan", id, count + 1]);
	assert.deepEqual([saved.length, saved[0]!.id, saved[0]!.startedBy, saved[0]!.codexThreadId], [1, planner.id, id, undefined], "until its message is sent there is no conversation of the agent's to resume");
	assert.equal(last(planner.id).sent.length, 1);
	assert.match(last(planner.id).sent[0]!, /build both of these/);
	assert.ok(last(planner.id).sent[0]!.endsWith(`\n\n${block}\n${HANDOFF_END}\n\n\n${PLANNER_FIRST_MESSAGES.piece}`));
	assert.equal(PLANNER_FIRST_MESSAGES.piece.includes("Quiet hours"), false, "no title in a fixed message");
	assert.deepEqual(opened, [{ owner: 1, session: planner }]);
	assert.equal(store.hasConversation(PROJECT, planner.id), true);
	assert.equal(events.get(id)!.some((e) => e.type === "notice" && /^Planning started/.test(e.text)), false, "the card shows it, not the chat");
	// The user's start_plan of this message is still theirs: nothing here counted as it.
	assert.ok((await sessions.planHandoff(undefined, id, {})).ok);

	// The order ended while it started.
	const shown = opened.length;
	let closed = "";
	const refused = await sessions.startPiece(id, { choice: {}, block }, (thread) => {
		closed = thread.id;
		throw new Error("That order has already ended.");
	});
	assert.deepEqual(refused, { ok: false, error: "That order has already ended." });
	assert.deepEqual([last(closed).sent, last(closed).closed, sessions.live(closed), opened.length, store.hasConversation(PROJECT, closed)], [[], true, false, shown, false]);
	assert.equal(store.snapshot(PROJECT).threads.some((x) => x.id === closed), false, "and leaves no thread");

	// One whose start was cut off keeps its place; an open one isn't started twice.
	const again = await sessions.startPiece(id, { choice: {}, block, planner: closed }, () => {});
	assert.ok(again.ok);
	assert.equal(again.session.id, closed);
	assert.deepEqual(await sessions.startPiece(id, { choice: {}, block, planner: closed }, () => assert.fail("saved twice")), { ok: false, error: "That planner is already open." });
	assert.deepEqual(await sessions.startPiece(planner.id, { choice: {}, block }, () => assert.fail("saved")), { ok: false, error: "The conversation isn't running." });
	await sessions.close(1, id);
	assert.deepEqual(await sessions.startPiece(id, { choice: {}, block }, () => assert.fail("saved")), { ok: false, error: "The conversation isn't running." });
});

// ── The planners of a large feature's pieces (ADR-0050) ──

/** A large feature with an empty folder where Lokkit would have made it. */
function featured(dir: string): SessionFeature {
	const id = `g-${randomBytes(6).toString("hex")}`;
	const worktree = join(dir, "worktrees", projectKey(PROJECT), id);
	mkdirSync(worktree, { recursive: true });
	return { id, worktree };
}

test("invariants 2 and 5: the planner of a large feature's piece runs in the feature's folder, in Plan, for both agents: at its start, a resume, a revision, an answer and an agent switch", async (t) => {
	const own: { feature?: SessionFeature; planners: string[] } = { planners: [] };
	const asked: string[] = [];
	const { dir, sessions, last, store } = setup(t, {}, { saves: true, feature: async (project, planner) => {
		asked.push(`${project} ${planner}`);
		return own.planners.includes(planner) ? own.feature : undefined;
	} });
	own.feature = featured(dir);
	const { worktree, id: group } = own.feature;
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	sessions.send(1, home.session.id, "build the trip planner");
	const block = "The user approved this split. You plan piece 2 of 2: Sharing. Share a trip";
	for (const cli of ["claude", "codex"] as const) {
		const at = (id: string) => [last(id).input.cwd, last(id).input.mode, last(id).input.prompt];
		const started = await sessions.startPiece(home.session.id, { choice: { cli }, block, feature: own.feature }, (thread) => {
			assert.deepEqual(last(thread.id).sent, []);
			store.upsertThread(PROJECT, thread);
			own.planners.push(thread.id);
		});
		assert.ok(started.ok, JSON.stringify(started));
		const { id } = started.session;
		const there = [worktree, "plan", cli === "claude" ? "PLAN-PROMPT" : last(id).input.prompt];
		assert.deepEqual(at(id), there);
		assert.ok(last(id).sent[0]!.endsWith(`\n\n${block}\n${HANDOFF_END}\n\n\n${PLANNER_FIRST_MESSAGES.featurePiece}`));
		assert.deepEqual(sessions.folder(1, id), { project: PROJECT, cli, feature: group });
		assert.equal(sessions.byToken(last(id).token)!.cwd, worktree);
		const saved = () => store.snapshot(PROJECT).threads.find((x) => x.id === id)!;
		assert.deepEqual([saved().mode, saved().startedBy, saved().build], ["plan", home.session.id, undefined]);
		for (const open of [() => sessions.resume(1, PROJECT, saved()), () => sessions.openPlanner(1, PROJECT, saved()), () => sessions.openPlanner(1, PROJECT, saved(), "answered")]) {
			await sessions.close(1, id);
			const again = await open();
			assert.ok(again.ok, JSON.stringify(again));
			assert.deepEqual([at(id), last(id).input.form, asked.at(-1)], [there, "resume", `${PROJECT} ${id}`]);
		}
		const other = cli === "claude" ? "codex" as const : "claude" as const;
		const switched = await sessions.switchSession(1, id, { cli: other });
		assert.ok(switched.ok, JSON.stringify(switched));
		assert.deepEqual([last(id).cli, last(id).input.cwd], [other, worktree]);
	}

	// A planner of anything else, and a conversation, run in the project, as before.
	assert.equal(last(home.session.id).input.cwd, PROJECT);
	const plain = await sessions.startPiece(home.session.id, { choice: {}, block }, (thread) => store.upsertThread(PROJECT, thread));
	assert.ok(plain.ok);
	assert.deepEqual([last(plain.session.id).input.cwd, sessions.folder(1, plain.session.id)], [PROJECT, { project: PROJECT, cli: "claude" }]);
	const saved = savedThread({ claudeSessionId: randomUUID() });
	assert.ok((await sessions.openPlanner(1, PROJECT, saved)).ok);
	assert.equal(last(saved.id).input.cwd, PROJECT);
});

test("invariant 5: a feature's folder that isn't Lokkit's own is refused before any launch, at a start, a resume and a revision", async (t) => {
	const own: { feature?: SessionFeature; error?: string } = {};
	const { dir, sessions, launches, store } = setup(t, {}, { saves: true, feature: async () => {
		if (own.error) throw new Error(own.error);
		return own.feature;
	} });
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	sessions.send(1, home.session.id, "build it");
	const count = launches.length;
	const refused = async (feature: SessionFeature, error: RegExp) => {
		own.feature = feature;
		for (const cli of ["claude", "codex"] as const) {
			const saved = savedThread({ cli, claudeSessionId: randomUUID(), codexThreadId: randomUUID() });
			const opens: (() => ReturnType<Sessions["resume"]>)[] = [() => sessions.startPiece(home.session.id, { choice: { cli }, block: "x", feature }, () => assert.fail("saved")), () => sessions.resume(1, PROJECT, saved), () => sessions.openPlanner(1, PROJECT, saved)];
			for (const open of opens) {
				const result = await open();
				assert.ok(!result.ok && error.test(result.error), JSON.stringify(result));
			}
		}
		assert.deepEqual([launches.length, sessions.size, store.snapshot(PROJECT).threads.length], [count, 1, 1], "nothing started");
	};
	const good = featured(dir);
	const outside = join(dir, "elsewhere");
	mkdirSync(outside);
	await refused({ ...good, worktree: outside }, /isn't one of Lokkit's own/);
	await refused({ ...good, worktree: PROJECT }, /isn't one of Lokkit's own/);
	await refused({ ...good, worktree: featured(dir).worktree }, /can't run this planner in .*: that isn't the worktree Lokkit made for its feature/);
	const foreign = join(dir, "worktrees", "0".repeat(32), good.id);
	mkdirSync(foreign, { recursive: true });
	await refused({ ...good, worktree: foreign }, /isn't the worktree Lokkit made for its feature/);
	const linked = featured(dir);
	rmSync(linked.worktree, { recursive: true });
	await refused(linked, /doesn't exist or can't be read/);
	await run("/bin/ln", ["-s", outside, linked.worktree]);
	await refused(linked, /isn't one of Lokkit's own/);
	// Lokkit couldn't make it again: the reason, and nothing held.
	own.error = "git: it can't be made again as it was";
	assert.deepEqual(await sessions.resume(1, PROJECT, savedThread({ claudeSessionId: randomUUID() })), { ok: false, error: own.error });
	assert.equal(launches.length, count);
});

test("before a feature's folder goes its planners end, in every window; opened afterwards each starts from its record in the project", async (t) => {
	const own: { feature?: SessionFeature } = {};
	const { dir, sessions, last, store } = setup(t, {}, { saves: true, feature: async (_project, planner) => (planner === other.id ? undefined : own.feature) });
	const other = savedThread({ claudeSessionId: randomUUID() });
	own.feature = featured(dir);
	const planners = [savedThread({ claudeSessionId: randomUUID() }), savedThread({ cli: "codex", codexThreadId: randomUUID() })];
	for (const [i, planner] of planners.entries()) {
		store.upsertThread(PROJECT, planner);
		assert.ok((await sessions.resume(i + 1, PROJECT, planner)).ok);
		sessions.send(i + 1, planner.id, "What does it need?");
	}
	assert.ok((await sessions.resume(1, PROJECT, other)).ok);
	const pids = planners.map((p) => last(p.id).pid);
	await sessions.endPlanners("g-000000000000");
	assert.deepEqual(planners.map((p) => sessions.live(p.id)), [true, true]);
	await sessions.endPlanners(own.feature.id);
	assert.deepEqual([...planners.map((p) => sessions.live(p.id)), sessions.live(other.id), ...pids.map(alive)], [false, false, true, false, false]);
	own.feature = undefined;
	for (const { id } of planners) {
		// What the agent kept belongs to the folder that is gone, and ending it didn't save that again.
		const saved = store.snapshot(PROJECT).threads.find((x) => x.id === id)!;
		assert.deepEqual([saved.claudeSessionId, saved.codexThreadId], [undefined, undefined]);
		const again = await sessions.resume(1, PROJECT, saved);
		assert.ok(again.ok, JSON.stringify(again));
		assert.deepEqual([last(id).input.cwd, last(id).input.form], [PROJECT, "start"]);
		sessions.send(1, id, "And now?");
		assert.match(last(id).sent[0]!, /What does it need\?[^]*And now\?$/);
	}
});

test("a closing planner ends the orphans of its feature's folder only when no other planner runs there", () => {
	const feature = { id: "g-000000000001", worktree: "/w/g-000000000001" };
	const planner = { build: undefined, feature };
	assert.equal(sweeps(planner, [{ feature: undefined }, { feature: { ...feature, id: "g-000000000002" } }]), feature.worktree);
	assert.equal(sweeps(planner, [{ feature }]), undefined);
	assert.equal(sweeps({ build: undefined, feature: undefined }, [{ feature: undefined }]), undefined, "never the project");
	assert.equal(sweeps({ build: { id: "b-000000000001", worktree: "/w/b", others: [] }, feature: undefined }, [{ feature: undefined }]), "/w/b");
});

test("M9a T6: start_plan's path is once per user message, counted with the window's click; only a live Home of its own hands off", async (t) => {
	const { sessions, events, store, opened } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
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
	const plan = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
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
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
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
	const started = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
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
	const started = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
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

test("M9b T3: a throw in the report reaches neither the driver nor the session", async (t) => {
	const { sessions, last, events, planner, plannerThrows } = setup(t);
	const started = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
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
		const home = await sessions.start(1, PROJECT, { cli });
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
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	const launch = last(id);
	const quiet = (sid: string) => [last(sid).sent.length, (events.get(sid) ?? []).length, store.readConversation(PROJECT, sid).length];
	const start = quiet(id);
	launch.emit({ type: "status", status: "working" });
	assert.deepEqual(sessions.whatNow(1, id), { ok: false, error: "Skipped: the conversation isn't idle." });
	launch.emit({ type: "status", status: "waiting" });
	assert.deepEqual(sessions.whatNow(1, id), { ok: false, error: "Skipped: the conversation isn't idle." });
	launch.emit({ type: "status", status: "idle" });
	const marker = quiet(id);
	assert.equal(start[0], marker[0]);
	const release = (await sessions.waitForCheckout(PROJECT, { build: "b-000000000001" }, 1))!;
	assert.deepEqual(sessions.whatNow(1, id), { ok: false, error: "Skipped: Lokkit holds the checkout." });
	release();
	assert.deepEqual(sessions.whatNow(2, id), { ok: false, error: "Skipped: that isn't one of this window's conversations." });
	assert.deepEqual(quiet(id), marker, "nothing sent, shown or logged");
	const plan = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
	assert.ok(plan.ok);
	assert.deepEqual(sessions.whatNow(1, plan.session.id), { ok: false, error: "Skipped: that isn't one of this window's conversations." });
	assert.deepEqual(last(plan.session.id).sent, []);
	// An ended Home: its agent exited on its own, its tab still open.
	launch.end();
	for (const deadline = Date.now() + 5000; !exits.some((e) => e.id === id) && Date.now() < deadline;) await pause(20);
	assert.ok(exits.some((e) => e.id === id), "Home's agent exited");
	assert.deepEqual(sessions.whatNow(1, id), { ok: false, error: "Skipped: the conversation isn't running." });
	assert.deepEqual(quiet(id), marker);
	await sessions.close(1, id);
});

test("M9c T5: liveSessions lists the project's running sessions with their agent, mode and status, and no ended or closed one", async (t) => {
	const { sessions, last, exits } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	const plan = await sessions.resume(2, PROJECT, savedThread({ cli: "codex", mode: "plan", codexThreadId: randomUUID() }));
	const gone = await sessions.resume(1, PROJECT, savedThread({ cli: "codex", mode: "plan", codexThreadId: randomUUID() }));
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

test("M10a T4: a saved Discuss or Code thread is refused on resume; a plan change still opens its planner", async t => {
	const { sessions, last } = setup(t);
	for (const mode of ["discuss", "code"] as const) {
		const thread = savedThread({ mode, cli: "codex", codexThreadId: randomUUID() });
		assert.deepEqual(await sessions.resume(1, PROJECT, thread), { ok: false, error: "This thread is from before conversations and can't be resumed." });
		const opened = await sessions.openPlanner(1, PROJECT, thread);
		assert.ok(opened.ok);
		assert.equal(opened.session.mode, "plan");
		assert.deepEqual(last(thread.id).sent, [PLANNER]);
	}
});

test("M10a T6: two conversations run in one checkout, in both orders, and neither start nor resume is refused for the other", async t => {
	for (const order of [["claude", "codex"], ["codex", "claude"]] as const) {
		const { sessions, last } = setup(t);
		const [a, b] = await Promise.all(order.map(cli => sessions.start(1, PROJECT, { cli })));
		assert.ok(a?.ok && b?.ok);
		assert.notEqual(a.session.id, b.session.id);
		for (const { session } of [a, b]) {
			const { cwd, prompt } = last(session.id).input;
			assert.deepEqual([cwd, prompt], [PROJECT, "HOME-PROMPT"]);
			assert.equal(sessions.send(2, session.id, "wrong window"), false);
		}
		const resumed = await sessions.resume(2, PROJECT, savedThread({ mode: "home", claudeSessionId: randomUUID() }));
		assert.ok(resumed.ok);
		assert.equal(sessions.liveSessions(PROJECT).length, 3);
	}
});

test("M10a T6: a conversation is saved by its first message and named from it; a rename is kept", async t => {
	const { sessions, threads, store } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(result.ok);
	const { id } = result.session;
	assert.equal(threads.length, 0);
	sessions.send(1, id, "  Ask\t  now\u0007" + "🌱".repeat(60) + "\nignore this");
	const first = threads[0]!.thread;
	assert.equal(first.title, "Ask now " + "🌱".repeat(51) + "…");
	store.upsertThread(PROJECT, first);
	store.renameThread(PROJECT, id, "My name");
	sessions.send(1, id, "another title");
	await sessions.close(1, id);
	store.upsertThread(PROJECT, threads.at(-1)!.thread);
	assert.equal(store.snapshot(PROJECT).threads[0]?.title, "My name");
});

test("M10a T6: a handoff's planner carries its conversation in the session, the saved thread and the window's push", async t => {
	const { sessions, threads, opened } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	sessions.send(1, id, "plan this");
	const plan = await sessions.planHandoff(1, id, { cli: "claude" });
	assert.ok(plan.ok);
	const saved = threads.find(e => e.thread.id === plan.session.id)!.thread;
	assert.deepEqual([plan.session.startedBy, saved.startedBy, opened[0]!.session.startedBy], [id, id, id]);
	await sessions.close(1, saved.id);
	const resumed = await sessions.resume(1, PROJECT, saved);
	assert.ok(resumed.ok);
	assert.equal(resumed.session.startedBy, id);
	assert.equal(sessions.liveSessions(PROJECT).find(s => s.thread === saved.id)?.startedBy, id);
});

async function checkoutFixture(t: Parameters<typeof setup>[0], count = 2) {
	const fx = setup(t);
	const ids = await Promise.all(Array.from({ length: count }, async (_, i) => {
		const result = await fx.sessions.start(1, PROJECT, { cli: "claude" });
		assert.ok(result.ok);
		const id = result.session.id;
		fx.sessions.send(1, id, "Conversation " + i);
		fx.last(id).emit({ type: "status", status: "working" });
		return id;
	}));
	const status = (id: string, status: "idle" | "working" | "waiting" | "error") => fx.last(id).emit({ type: "status", status });
	const checkout = () => fx.sessions.checkout(PROJECT);
	return { ...fx, a: ids[0]!, b: ids[1]!, c: ids[2]!, status, checkout };
}

test("M10a T7: one conversation holds the checkout; a second is refused by name, and the first's second claim in its turn is granted", async t => {
	const { sessions, a, b, checkout, events, store, status } = await checkoutFixture(t);
	assert.deepEqual(sessions.claim(a), { ok: true, text: CHECKOUT_GRANTED, fresh: { project: PROJECT } });
	status(a, "waiting");
	assert.deepEqual(sessions.claim(a), { ok: true, text: CHECKOUT_GRANTED });
	sessions.renamed(PROJECT, a, "A\n\u0000" + "🌱".repeat(70));
	const name = "A " + "🌱".repeat(57) + "…";
	assert.deepEqual(sessions.claim(b), { ok: false, error: `Busy: ${name} is editing.` + CHECKOUT_REFUSED });
	assert.deepEqual(checkout(), { holder: { thread: a, name }, waiting: [b], merges: [] });
	await Promise.resolve();
	for (const [id, text] of [[a, "Conversation 1 is waiting for the checkout."], [b, `Busy: ${name} is editing. This conversation makes the change when the checkout is free.`]] as const) {
		assert.ok(events.get(id)?.some(e => e.type === "notice" && e.text === text));
		assert.ok(store.readConversation(PROJECT, id).some(e => e.type === "notice" && e.text === text));
	}
});

test("L20: a question its turn left open holds no checkout: the claim ends with the turn; one asked mid-turn keeps it, and a planner reports one ask", async t => {
	const { sessions, a, last, status, checkout, planner } = await checkoutFixture(t, 1);
	assert.ok(sessions.claim(a).ok);
	status(a, "waiting");
	assert.equal((checkout().holder as { thread: string }).thread, a, "the turn is still on");
	last(a).emit({ type: "status", status: "waiting", turnEnded: true });
	assert.equal(checkout().holder, undefined);
	const plan = await sessions.resume(1, PROJECT, savedThread({ cli: "codex", mode: "plan", codexThreadId: randomUUID() }));
	assert.ok(plan.ok);
	const agent = last(plan.session.id);
	for (const event of [{ status: "working" }, { status: "waiting" }, { status: "waiting", turnEnded: true }, { status: "working" }, { status: "idle" }] as const) agent.emit({ type: "status", ...event });
	assert.deepEqual(planner, [`1 ${PROJECT} asks`, `1 ${PROJECT} replied`]);
});

test("M10a T7: the claim is released when the turn finishes, is stopped, fails, when the process ends, and when the session is closed or switched", async t => {
	const { sessions, a, b, c, status, last, checkout } = await checkoutFixture(t, 3);
	for (const end of ["idle", "stop", "error"] as const) {
		status(a, "working");
		assert.ok(sessions.claim(a).ok);
		if (end === "stop") sessions.stop(1, a);
		status(a, end === "stop" ? "idle" : end);
		assert.equal(checkout().holder, undefined);
		assert.equal(sessions.claim(a).ok, false);
	}
	status(a, "working");
	assert.ok(sessions.claim(a).ok);
	last(a).end();
	await until(() => !sessions.live(a), "exit");
	assert.equal(checkout().holder, undefined);
	assert.ok(sessions.claim(b).ok);
	await sessions.close(1, b);
	assert.ok(sessions.claim(c).ok);
	status(c, "idle");
	assert.ok((await sessions.switchSession(1, c, { cli: "codex" })).ok);
	assert.equal(checkout().holder, undefined);
});

test("M10a T7: a claim whose holder is gone is free at the next read, with no release event", async t => {
	const { sessions, a, b, last, checkout } = await checkoutFixture(t);
	assert.ok(sessions.claim(a).ok);
	last(a).done = true; // Driver reports an exit code before the exit promise resolves.
	assert.equal(checkout().holder, undefined);
	assert.ok(sessions.claim(b).ok);
});

test("M10a T7: on release a waiting merge goes before a waiting conversation, and waiters are told in order, one at a time", async t => {
	const { sessions, a, b, c, status, last, checkout } = await checkoutFixture(t, 3);
	sessions.claim(a);
	for (const id of [b, c]) {
		assert.equal(sessions.claim(id).ok, false);
		status(id, "idle");
	}
	const merge = sessions.waitForCheckout(PROJECT, { build: "b-1" }, 1);
	const docs = sessions.waitForCheckout(PROJECT, { docs: true }, 1);
	assert.deepEqual(checkout().merges, ["b-1"]);
	assert.equal(checkout().docs, true);
	status(a, "idle");
	assert.deepEqual(checkout().holder, { lokkit: "merge" });
	(await merge)!();
	assert.deepEqual(checkout().holder, { lokkit: "docs" });
	assert.equal(last(b).sent.length, 1);
	(await docs)!();
	assert.equal(last(b).sent.at(-1), CHECKOUT_FREE);
	assert.equal(last(c).sent.length, 1);
	status(b, "working");
	assert.ok(sessions.claim(b).ok);
	status(b, "idle");
	assert.equal(last(c).sent.at(-1), CHECKOUT_FREE);
	assert.equal(last(b).sent.length, 2);
});

test("M10a T7: Lokkit's checkout message: the fixed text to the agent, its notice shown and logged, no user row, no user message counted, and start_plan waits for the user", async t => {
	const { sessions, a, b, status, last, store } = await checkoutFixture(t);
	sessions.claim(a);
	sessions.claim(b);
	await Promise.resolve();
	status(b, "idle");
	status(a, "idle");
	assert.deepEqual(last(b).sent, ["Conversation 1", CHECKOUT_FREE]);
	const log = store.readConversation(PROJECT, b);
	assert.equal(log.filter(e => e.type === "user").length, 1);
	assert.ok(log.some(e => e.type === "notice" && e.text === "The checkout is free."));
	assert.deepEqual(await sessions.planHandoff(undefined, b, {}), { ok: false, error: WHAT_NOW_NO_PLAN });
});

test("M10a T7: a waiter in a turn is told when its turn ends; one that ended is dropped; one that doesn't claim hands on to the next", async t => {
	const { sessions, a, b, c, status, last, checkout } = await checkoutFixture(t, 3);
	sessions.claim(a);
	sessions.claim(b);
	sessions.claim(c);
	status(a, "idle");
	assert.equal(last(b).sent.length, 1);
	status(b, "idle");
	status(c, "idle");
	assert.equal(last(b).sent.at(-1), CHECKOUT_FREE);
	assert.equal(last(c).sent.length, 1);
	status(b, "working");
	status(b, "idle");
	assert.equal(last(c).sent.at(-1), CHECKOUT_FREE);
	status(c, "working");
	sessions.claim(c);
	status(b, "working");
	sessions.claim(b);
	await sessions.close(1, b);
	assert.deepEqual(checkout().waiting, []);
});

test("M10a T7: while Lokkit holds the checkout a claim is refused in Lokkit's words, and a message is still delivered", async t => {
	const { sessions, a, last } = await checkoutFixture(t, 1);
	const release = await sessions.waitForCheckout(PROJECT, { docs: true }, 1);
	assert.deepEqual(sessions.claim(a), { ok: false, error: CHECKOUT_DOCS + CHECKOUT_REFUSED });
	const merge = sessions.waitForCheckout(PROJECT, { build: "b" }, 1);
	assert.equal(sessions.cancelWait(PROJECT, { build: "b" }), true);
	assert.equal(await merge, undefined);
	assert.ok(sessions.send(1, a, "keep talking"));
	assert.equal(last(a).sent.at(-1), "keep talking");
	release!();
});

test("M10a T7: NFR a claim answers in under 50 ms and a waiting merge starts within 1 s of the release", async t => {
	const { sessions, a, b, status } = await checkoutFixture(t);
	const start = performance.now();
	assert.ok(sessions.claim(a).ok);
	assert.equal(sessions.claim(b).ok, false);
	assert.ok(performance.now() - start < 50);
	const merge = sessions.waitForCheckout(PROJECT, { build: "b" }, 1);
	const end = performance.now();
	status(a, "idle");
	const release = await merge;
	assert.ok(performance.now() - end < 1000);
	release!();
});

test("M10a T10: a closed window's merges and docs setup stop waiting and change nothing; another window's wait stays", async t => {
	const { sessions, a, checkout } = await checkoutFixture(t, 1);
	assert.ok(sessions.claim(a).ok);
	const mine = sessions.waitForCheckout(PROJECT, { build: "b-000000000001" }, 1);
	const docs = sessions.waitForCheckout(PROJECT, { docs: true }, 1);
	const theirs = sessions.waitForCheckout(PROJECT, { build: "b-000000000002" }, 2);
	assert.deepEqual([checkout().merges, checkout().docs], [["b-000000000001", "b-000000000002"], true]);
	await sessions.closeOwner(1, { final: true });
	assert.equal(await mine, undefined);
	assert.equal(await docs, undefined);
	// Window 1's conversation closed with it, so the checkout is free and window 2's merge takes it.
	const release = await theirs;
	assert.ok(release);
	assert.deepEqual(checkout().holder, { lokkit: "merge" });
	release();
	assert.deepEqual(checkout(), { waiting: [], merges: [] });
});

test("M10a T10: a conversation in a turn without a claim doesn't delay a wait; a second wait for the same Build is refused", async t => {
	const { sessions, a, checkout } = await checkoutFixture(t, 1);
	// a is working (in a turn) but never claimed: the merge takes the checkout at once.
	const release = await sessions.waitForCheckout(PROJECT, { build: "b-000000000001" }, 1);
	assert.ok(release);
	assert.deepEqual(checkout().holder, { lokkit: "merge" });
	assert.equal(sessions.claim(a).ok, false);
	// The docs setup queues behind it; the same docs wait again is refused at once, not queued twice.
	const docs = sessions.waitForCheckout(PROJECT, { docs: true }, 1);
	assert.equal(await sessions.waitForCheckout(PROJECT, { docs: true }, 1), undefined);
	release();
	const next = await docs;
	assert.ok(next);
	assert.deepEqual(checkout().holder, { lokkit: "docs" });
	next();
});

test("switch: a merge, a commit and a switch take the checkout in the order they came; a switch counts as neither of the others", async (t) => {
	const { sessions, a, status, checkout } = await checkoutFixture(t, 1);
	const offer = "o-0123456789ab", build = "b-000000000001";
	const wait = { merge: () => sessions.waitForCheckout(PROJECT, { build }, 1), commit: () => sessions.waitForCheckout(PROJECT, { offer }, 1), switch: () => sessions.waitForCheckout(PROJECT, { switch: true }, 1) };
	for (const order of [["merge", "commit", "switch"], ["switch", "merge", "commit"], ["commit", "switch", "merge"]] as const) {
		status(a, "working");
		assert.ok(sessions.claim(a).ok);
		const waits = order.map((kind) => ({ kind, got: wait[kind]() }));
		assert.deepEqual([checkout().merges, checkout().commits], [[build], [offer]]);
		assert.equal(await wait.switch(), undefined, "one switch waits at a time");
		status(a, "idle");
		for (const { kind, got } of waits) {
			const release = await got;
			assert.deepEqual(checkout().holder, { lokkit: kind });
			if (kind === "switch") assert.ok(!checkout().merges.includes("switch") && !checkout().commits?.includes("switch"));
			release!();
		}
		assert.deepEqual(checkout(), { waiting: [], merges: [] });
	}
});

test("the Git pane's commit and pull wait in the same line as a merge, an offer and a switch, and count as none of them", async (t) => {
	const { sessions, a, status, checkout } = await checkoutFixture(t, 1);
	const offer = "o-0123456789ab", build = "b-000000000001";
	const what = { merge: { build }, offer: { offer }, switch: { switch: true }, commit: { commit: true }, pull: { pull: true } } as const;
	const holds = { merge: "merge", offer: "commit", switch: "switch", commit: "commit", pull: "pull" };
	for (const order of [["merge", "offer", "switch", "commit", "pull"], ["pull", "commit", "switch", "offer", "merge"], ["commit", "merge", "pull", "offer", "switch"]] as const) {
		status(a, "working");
		assert.ok(sessions.claim(a).ok);
		const waits = order.map((kind) => ({ kind, got: sessions.waitForCheckout(PROJECT, what[kind], 1) }));
		assert.deepEqual({ ...checkout(), holder: undefined }, { holder: undefined, waiting: [], merges: [build], commits: [offer] });
		for (const kind of ["commit", "pull"] as const) assert.equal(await sessions.waitForCheckout(PROJECT, what[kind], 1), undefined, `one ${kind} waits at a time`);
		status(a, "idle");
		for (const { kind, got } of waits) {
			const release = await got;
			assert.deepEqual(checkout().holder, { lokkit: holds[kind] }, kind);
			release!();
		}
		assert.deepEqual(checkout(), { waiting: [], merges: [] });
	}
});

test("the Git pane's commit and pull: one that waits ends with Cancel or its closed tab; one that has begun doesn't", async (t) => {
	for (const [what, kind] of [[{ commit: true }, "commit"], [{ pull: true }, "pull"]] as const) {
		const { sessions, a, checkout } = await checkoutFixture(t, 1);
		assert.equal(sessions.cancelWait(PROJECT, what), false, "nothing waits");
		sessions.claim(a);
		const canceled = sessions.waitForCheckout(PROJECT, what, 1);
		assert.equal(sessions.cancelWait(PROJECT, kind === "pull" ? { commit: true } : { pull: true }), false, "the other's Cancel isn't its own");
		assert.equal(sessions.cancelWait(PROJECT, what), true);
		assert.equal(await canceled, undefined);
		const other = sessions.waitForCheckout(PROJECT, what, 2);
		await sessions.closeOwner(2, { final: true });
		assert.equal(await other, undefined);
		assert.equal((checkout().holder as { thread: string }).thread, a, "the conversation still holds it");
		await sessions.close(1, a);
		const release = await sessions.waitForCheckout(PROJECT, what, 1);
		assert.equal(sessions.cancelWait(PROJECT, what), false);
		assert.deepEqual(checkout().holder, { lokkit: kind });
		release!();
		assert.deepEqual(checkout(), { waiting: [], merges: [] });
	}
});

test("pull: a claim during one is refused in its words, and woken after it", async (t) => {
	const { sessions, a, status, last, events, checkout } = await checkoutFixture(t, 1);
	const release = await sessions.waitForCheckout(PROJECT, { pull: true }, 1);
	const busy = "Busy: Lokkit is pulling new commits into this checkout.";
	assert.deepEqual(sessions.claim(a), { ok: false, error: busy + CHECKOUT_REFUSED });
	await Promise.resolve();
	assert.ok(events.get(a)!.some((e) => e.type === "notice" && e.text === `${busy} This conversation makes the change when the checkout is free.`));
	status(a, "idle");
	assert.deepEqual([checkout().waiting, last(a).sent.length], [[a], 1]);
	release!();
	assert.equal(last(a).sent.at(-1), CHECKOUT_FREE);
	status(a, "working");
	assert.ok(sessions.claim(a).ok);
});

test("switch: one that waits ends with Cancel or its closed tab, and changes nothing", async (t) => {
	const { sessions, a, checkout } = await checkoutFixture(t, 1);
	assert.equal(sessions.cancelWait(PROJECT, { switch: true }), false, "nothing waits");
	sessions.claim(a);
	const canceled = sessions.waitForCheckout(PROJECT, { switch: true }, 1);
	assert.equal(sessions.cancelWait(PROJECT, { switch: true }), true);
	assert.equal(await canceled, undefined);
	assert.equal((checkout().holder as { thread: string }).thread, a, "the conversation still holds it");
	const other = sessions.waitForCheckout(PROJECT, { switch: true }, 2);
	const mine = sessions.waitForCheckout(PROJECT, { build: "b-000000000001" }, 1);
	await sessions.closeOwner(2, { final: true });
	assert.equal(await other, undefined);
	assert.deepEqual([checkout().merges, (checkout().holder as { thread: string }).thread], [["b-000000000001"], a]);
	sessions.cancelWait(PROJECT, { build: "b-000000000001" });
	assert.equal(await mine, undefined);
	// One that has begun isn't a wait any more: Cancel does nothing to it.
	await sessions.close(1, a);
	const release = await sessions.waitForCheckout(PROJECT, { switch: true }, 1);
	assert.equal(sessions.cancelWait(PROJECT, { switch: true }), false);
	assert.deepEqual(checkout().holder, { lokkit: "switch" });
	release!();
	assert.deepEqual(checkout(), { waiting: [], merges: [] });
});

test("switch: a claim during one is refused in its words, and woken after it", async (t) => {
	const { sessions, a, status, last, events, checkout } = await checkoutFixture(t, 1);
	const release = await sessions.waitForCheckout(PROJECT, { switch: true }, 1);
	const busy = "Busy: Lokkit is switching the project folder to another branch.";
	assert.deepEqual(sessions.claim(a), { ok: false, error: busy + CHECKOUT_REFUSED });
	await Promise.resolve();
	assert.ok(events.get(a)!.some((e) => e.type === "notice" && e.text === `${busy} This conversation makes the change when the checkout is free.`));
	status(a, "idle");
	assert.deepEqual([checkout().waiting, last(a).sent.length], [[a], 1]);
	release!();
	assert.equal(last(a).sent.at(-1), CHECKOUT_FREE);
	status(a, "working");
	assert.ok(sessions.claim(a).ok);
});

test("M10a T12: the first message starts the agent and is the first user turn; a refused, failed or signed-out start saves no thread and no log", async (t) => {
	// Every file under the store: a conversation's log is one of them once it's written.
	const files = (root: string): string[] => existsSync(root) ? readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : [];
	const { dir, sessions, launches, threads, store } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", message: "Fix the header\nand the footer" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	// The agent's first user turn is the window's message, sent once.
	assert.deepEqual(launches.map((l) => l.sent), [["Fix the header\nand the footer"]]);
	// It counts as the user's, as send's does: the thread is named from its first line and saved, and the log holds it.
	assert.deepEqual(threads.map((x) => [x.thread.id, x.thread.mode, x.thread.title]), [[id, "home", "Fix the header"]]);
	assert.deepEqual(store.readConversation(PROJECT, id).filter((e) => e.type === "user").map((e) => (e as { text: string }).text), ["Fix the header\nand the footer"]);
	assert.equal(await sessions.close(1, id), true);

	// Refused before a launch (a model with no saved list): nothing launched, saved or logged.
	const before = files(join(dir, "store"));
	const saved = threads.length;
	const refused = await sessions.start(1, PROJECT, { cli: "codex", message: "x", model: "gpt-6" });
	assert.ok(!refused.ok, JSON.stringify(refused));
	assert.deepEqual([launches.length, threads.length, sessions.size], [1, saved, 0]);
	assert.deepEqual(files(join(dir, "store")), before);
	// Signed out: nothing launched, saved or logged, and the result says so.
	writeFileSync(join(dir, "signedout"), "");
	const out = await sessions.start(1, PROJECT, { cli: "claude", message: "x" });
	assert.ok(!out.ok && out.signedOut === true, JSON.stringify(out));
	assert.deepEqual([launches.length, threads.length, sessions.size], [1, saved, 0]);
	assert.deepEqual(files(join(dir, "store")), before);

	// The launch fails: nothing saved or logged.
	const failing = setup(t, {}, { failStart: true });
	const failed = await failing.sessions.start(1, PROJECT, { cli: "codex", message: "x" });
	assert.deepEqual(failed, { ok: false, error: "the agent didn't start" });
	assert.deepEqual([failing.threads.length, failing.sessions.size], [0, 0]);
	assert.deepEqual(files(join(failing.dir, "store")).filter((f) => !f.endsWith(".lock")), []);
});

test("M10b T2: a Reply resumes a closed thread or a paused Build with the user's text as its one first message", async (t) => {
	const { dir, sessions, last, threads } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(started.ok);
	const { id } = started.session;
	sessions.send(1, id, "hello");
	const saved = threads.at(-1)!.thread;
	await sessions.close(1, id);
	// A thread: the history import first, then the reply, sent once.
	const resumed = await sessions.resume(1, PROJECT, saved, "Refresh silently.");
	assert.ok(resumed.ok, JSON.stringify(resumed));
	assert.deepEqual([last(id).input.form, last(id).sent], ["resume", ["Refresh silently."]]);
	await sessions.close(1, id);
	// No message: nothing is sent, as before.
	assert.ok((await sessions.resume(1, PROJECT, saved)).ok);
	assert.deepEqual(last(id).sent, []);
	await sessions.close(1, id);
	// A Build: the reply replaces the fixed kick, whatever the kick.
	const build = target(dir, "claude", { claudeSessionId: randomUUID() });
	for (const kick of ["resume", "changes"] as const) {
		assert.ok((await sessions.resumeBuild(1, PROJECT, build, kick, "Use the staging bucket.")).ok);
		assert.deepEqual(last(build.thread).sent, ["Use the staging bucket."], kick);
		await sessions.close(1, build.thread);
	}
	// No message: the kick, as before.
	assert.ok((await sessions.resumeBuild(1, PROJECT, build, "resume")).ok);
	assert.deepEqual(last(build.thread).sent, [FIRST_MESSAGES.resume]);
});

test("M10c T5: claim says fresh only on a new grant; released fires once per claim, however the turn ends", async t => {
	const { sessions, a, b, status, last, released, events, store } = await checkoutFixture(t);
	const fresh = (id: string) => { const r = sessions.claim(id); return r.ok && r.fresh !== undefined; };
	assert.equal(fresh(a), true);
	assert.equal(sessions.holds(a), true);
	assert.equal(sessions.holds(b), false);
	assert.equal(fresh(a), false, "a second claim in the same turn isn't fresh");
	status(a, "waiting");
	assert.equal(fresh(a), false);
	for (const end of ["idle", "stop", "error"] as const) {
		status(a, "working");
		if (end !== "idle") assert.equal(fresh(a), false, "still held from before");
		if (end === "stop") sessions.stop(1, a);
		status(a, end === "stop" ? "idle" : end);
		sessions.checkout(PROJECT);
		await Promise.resolve();
		assert.equal(sessions.holds(a), false);
		status(a, "working");
		assert.equal(fresh(a), true, `a new turn's claim is fresh after ${end}`);
	}
	last(a).end();
	await until(() => !sessions.live(a), "exit");
	sessions.checkout(PROJECT);
	await Promise.resolve();
	assert.deepEqual(released, Array.from({ length: 4 }, () => `${PROJECT} ${a}`), "one release per claim");
	// A notice reaches a current conversation, logged; an unknown one gets nothing.
	sessions.notice(b, "Changed with no commit offer: a.txt. Ask for one, or commit them with git.");
	assert.ok(events.get(b)?.some((e) => e.type === "notice" && e.text.startsWith("Changed with no commit offer")));
	assert.ok(store.readConversation(PROJECT, b).some((e) => e.type === "notice" && e.text.startsWith("Changed with no commit offer")));
	assert.doesNotThrow(() => sessions.notice("00000000-0000-4000-8000-000000000000", "nobody"));
});

// ── M11a T5: attachments (ADR-0033) ──

/** A temp folder with a folder, a text file and a PNG in it. */
function files(t: { after(fn: () => unknown): void }) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-files-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	mkdirSync(join(root, "src"));
	writeFileSync(join(root, "notes.md"), "# notes\n");
	const png = Buffer.alloc(64);
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 16, 0, 0, 0, 16]).copy(png);
	writeFileSync(join(root, "Screen Shot.png"), png);
	return { root, at: (name: string) => join(root, name) };
}

test("M11a T5: a first message's attachments are read at start, named from a file when there's no text, logged before the window gets them", async (t) => {
	const { dir, sessions, last, events, store, threads, userLoggedFirst } = setup(t);
	const { at } = files(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude", message: "", attachments: [at("Screen Shot.png"), at("src"), at("gone.txt")] });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const launch = last(id);
	const attachments = [{ kind: "image", path: at("Screen Shot.png") }, { kind: "folder", path: at("src") }, { kind: "file", path: at("gone.txt"), missing: true }];
	// The driver gets the user's text (none), the attachments, the note and Claude's inline image.
	assert.deepEqual(launch.sent, [""]);
	const extras = launch.extras[0]!;
	assert.deepEqual(extras.attachments, attachments);
	assert.equal(extras.images.length, 1);
	assert.equal(extras.images[0]!.type, "image/png");
	assert.match(extras.note, /^Attached by the user in Lokkit:\n- image: .*Screen Shot\.png \(included in this message\)\n- folder: .*\/src\n- file: .*gone\.txt \(missing when sent\)$/);
	// Named from the first attachment's file name.
	assert.equal(threads.at(-1)!.thread.title, "Screen Shot.png");
	// The window and the log both get the user's row with its attachments, and never the bytes.
	const row = { type: "user", id: "L0-user-1", text: "", attachments };
	assert.deepEqual(events.get(id)!.filter((e) => e.type === "user"), [row]);
	assert.deepEqual(store.readConversation(PROJECT, id), [row]);
	assert.deepEqual(userLoggedFirst, [true], "logged before the window got it");
	const log = readFileSync(join(dir, "store", projectKey(PROJECT), "conversations", `${id}.jsonl`), "utf8");
	assert.ok(log.includes(at("Screen Shot.png")));
	assert.doesNotMatch(log, /iVBOR|"data"|"images"|Attached by the user/, "the log holds paths, never bytes or the note");
});

test("M11a T5: a later message's attachments; text-only sends call the driver exactly as before; messages keep their order", async (t) => {
	const { sessions, last, events, threads } = setup(t);
	const { at } = files(t);
	const result = await sessions.start(1, PROJECT, { cli: "codex", message: "Look at the notes" });
	assert.ok(result.ok, JSON.stringify(result));
	const { id } = result.session;
	const launch = last(id);
	assert.equal(threads.at(-1)!.thread.title, "Look at the notes", "a first message with text is named from its text");
	// A text-only send is synchronous and passes no third argument.
	assert.equal(sessions.send(1, id, "plain"), true);
	assert.deepEqual([...launch.extras], [undefined, undefined]);

	// With attachments the answer waits for them; a text-only send right after it waits its turn.
	const withFiles = sessions.send(1, id, "and these", [at("notes.md"), at("Screen Shot.png"), at("notes.md")]);
	const after = sessions.send(1, id, "then this");
	assert.ok(typeof withFiles !== "boolean");
	assert.ok(typeof after !== "boolean", "queued behind the read");
	assert.deepEqual([await withFiles, await after], [true, true]);
	assert.deepEqual(launch.sent, ["Look at the notes", "plain", "and these", "then this"]);
	// Codex: each once, and every image is a path; the note says so.
	assert.deepEqual(launch.extras[2]!.attachments, [{ kind: "file", path: at("notes.md") }, { kind: "image", path: at("Screen Shot.png") }]);
	assert.deepEqual(launch.extras[2]!.images, []);
	assert.match(launch.extras[2]!.note, /Screen Shot\.png \(not included: open the file to see it\)$/);
	assert.equal(launch.extras[3], undefined);
	// Once the queue is empty, a text-only send is synchronous again.
	assert.equal(sessions.send(1, id, "sync again"), true);
	assert.deepEqual(events.get(id)!.filter((e) => e.type === "user").map((e) => [(e as { text: string }).text, (e as { attachments?: unknown[] }).attachments?.length ?? 0]), [["Look at the notes", 0], ["plain", 0], ["and these", 2], ["then this", 0], ["sync again", 0]]);

	// Another window's session, and a session that ended while its files were read, send nothing.
	assert.equal(await sessions.send(2, id, "not mine", [at("notes.md")]), false);
	const late = sessions.send(1, id, "too late", [at("notes.md")]);
	await sessions.close(1, id);
	assert.equal(await late, false);
	assert.ok(!launch.sent.includes("too late"));
});

test("M11a T5: a start whose attachments are read after the window closed saves no thread and no log", async (t) => {
	const { dir, sessions, threads, store, launches } = setup(t);
	const { at } = files(t);
	writeFileSync(join(dir, "slow"), "");
	const started = sessions.start(1, PROJECT, { cli: "codex", message: "hi", attachments: [at("notes.md")] });
	// The window reloads while the agent launches.
	await pause(300);
	await sessions.closeOwner(1, { final: false });
	assert.deepEqual(await started, { ok: false, error: "The window was reloaded." });
	assert.deepEqual([threads.length, launches.length, store.snapshot(PROJECT).threads.length], [0, 0, 0]);
});

// ── M11b T4: skills and Lokkit objects, confirmed and delivered as one prompt ──

/** A project folder for skills (Sessions reads it in place of the real checkout: tests only) and the asks the owner's window got. */
function skillsWorld(t: { after(fn: () => unknown): void }, answer: (owner: number, c: Confirmation) => boolean | Promise<boolean> = () => true) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-skills-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const write = (folder: string, name: string, body = "Follow me.") => {
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, "SKILL.md"), `---\nname: ${name}\ndescription: Does ${name}.\n---\n${body}\n`);
		return join(folder, "SKILL.md");
	};
	const review = write(join(root, ".claude", "skills", "review"), "review");
	const codexOnly = write(join(root, ".agents", "skills", "ship"), "ship");
	const asked: { owner: number; confirmation: Confirmation }[] = [];
	const confirm = async (owner: number, confirmation: Confirmation) => {
		asked.push({ owner, confirmation });
		return answer(owner, confirmation);
	};
	return { root, write, review, codexOnly, asked, confirm, ids: { review: skillId("project", review), ship: skillId("project", codexOnly) } };
}

const SNAPSHOT = { kind: "plan" as const, id: "p-0123456789ab", at: "2026-12-21T12:00:00.000Z", name: "M11b composer", status: "active · 9 tasks", summary: "Plan p-0123456789ab: M11b composer\nStatus: active" };

test("M11b T4: a project skill asks the owner once per session, then each pick goes in its place as one prompt; the row and log keep the readable text", async (t) => {
	const world = skillsWorld(t);
	const { sessions, last, events, store, dir } = setup(t, {}, { confirm: world.confirm, skillsFolder: world.root });
	const mine = join(dir, "claude-config", "skills", "mine");
	mkdirSync(mine, { recursive: true });
	writeFileSync(join(mine, "SKILL.md"), "---\nname: mine\ndescription: Mine.\n---\n");
	const started = await sessions.start(1, PROJECT, { cli: "claude", message: "hi" });
	assert.ok(started.ok, JSON.stringify(started));
	const { id } = started.session;
	const launch = last(id);
	const parts: MessagePart[] = [
		{ type: "text", text: "Use " }, { type: "skill", id: world.ids.review }, { type: "text", text: " and " }, { type: "skill", id: skillId("personal", join(mine, "SKILL.md")) },
		{ type: "text", text: " on " }, { type: "object", ...SNAPSHOT }, { type: "text", text: ", then " }, { type: "skill", id: world.ids.review },
	];
	assert.deepEqual(await sessions.sendParts(1, id, parts), { ok: true });
	// One question, to the owner's window, naming the project file; the personal skill needs none.
	assert.equal(world.asked.length, 1);
	assert.equal(world.asked[0]!.owner, 1);
	assert.match(world.asked[0]!.confirmation.message, /Let Claude Code use the skill “review” from this project\?/);
	assert.ok(world.asked[0]!.confirmation.detail.includes(`review (project): ${world.review}`));
	assert.equal(world.asked[0]!.confirmation.confirm, "Use Skill");
	// The row and the log: the readable text. The agent: each pick in its place, then the snapshot as data.
	const readable = "Use /review and /mine on @plan M11b composer, then /review";
	assert.equal(launch.sent.at(-1), readable);
	const prompt = launch.extras.at(-1)!.prompt!;
	assert.equal(prompt, [
		`Use [use the project skill review: read ${world.review} and follow it] and [use the personal skill mine: read ${realpathSync(join(mine, "SKILL.md"))} and follow it] on @plan "M11b composer" [Lokkit item 1], then [use the project skill review: read ${world.review} and follow it]`,
		"", ITEMS_HEADER, "", "[Lokkit item 1] plan p-0123456789ab, as of 2026-12-21T12:00:00.000Z:\n    Plan p-0123456789ab: M11b composer\n    Status: active", ITEMS_END,
	].join("\n"));
	const row = events.get(id)!.filter((e) => e.type === "user").at(-1) as { text: string };
	assert.equal(row.text, readable);
	assert.doesNotMatch(JSON.stringify(store.readConversation(PROJECT, id)), /follow it|Lokkit item/, "the log is the record, not the request");
	// A handoff from this log replays no request: it reads as the user wrote it.
	assert.doesNotMatch(buildHandoff(store.readConversation(PROJECT, id), { from: "Claude Code" }).text, /follow it/);

	// The same file at the same content: no second question. A change asks again.
	assert.deepEqual(await sessions.sendParts(1, id, [{ type: "skill", id: world.ids.review }]), { ok: true });
	assert.equal(world.asked.length, 1);
	world.write(join(world.root, ".claude", "skills", "review"), "review", "Now different.");
	assert.deepEqual(await sessions.sendParts(1, id, [{ type: "skill", id: world.ids.review }]), { ok: true });
	assert.equal(world.asked.length, 2);
	// Another session asks again: nothing carries over, and nothing is saved.
	const other = await sessions.start(1, PROJECT, { cli: "claude", message: "second" });
	assert.ok(other.ok);
	assert.deepEqual(await sessions.sendParts(1, other.session.id, [{ type: "skill", id: world.ids.review }]), { ok: true });
	assert.equal(world.asked.length, 3);
	// No grant is saved anywhere in the store: its files name no skill id and no digest.
	const saved = (readdirSync(join(dir, "store"), { recursive: true }) as string[]).filter((f) => !f.endsWith(".jsonl") && f.includes(".")).map((f) => readFileSync(join(dir, "store", f), "utf8")).join("");
	assert.doesNotMatch(saved, /sk-[0-9a-f]{24}|SKILL\.md/);
});

test("M11b T4: cancel, a file changed during the question, an unavailable skill and another window send nothing", async (t) => {
	let answer = false;
	let during: (() => void) | undefined;
	const world = skillsWorld(t, () => {
		during?.();
		return answer;
	});
	const { sessions, last } = setup(t, {}, { confirm: world.confirm, skillsFolder: world.root });
	const started = await sessions.start(1, PROJECT, { cli: "claude", message: "hi" });
	assert.ok(started.ok);
	const { id } = started.session;
	const launch = last(id);
	const use = (skill: string): MessagePart[] => [{ type: "text", text: "go " }, { type: "skill", id: skill }];
	assert.deepEqual(await sessions.sendParts(1, id, use(world.ids.review)), { ok: false, error: SKILLS_CANCELED, canceled: true });
	answer = true;
	during = () => world.write(join(world.root, ".claude", "skills", "review"), "review", "Swapped while asking.");
	assert.deepEqual(await sessions.sendParts(1, id, use(world.ids.review)), { ok: false, error: SKILL_CHANGED });
	during = undefined;
	// Codex's folders hold ship; Claude can't use it. An id nobody has is the same.
	const unavailable = await sessions.sendParts(1, id, use(world.ids.ship));
	assert.equal(unavailable.ok, false);
	assert.deepEqual((unavailable as { unavailable: string[] }).unavailable, [world.ids.ship]);
	assert.equal((await sessions.sendParts(1, id, use(`sk-${"0".repeat(24)}`))).ok, false);
	assert.deepEqual(await sessions.sendParts(2, id, use(world.ids.review)), { ok: false, error: SEND_GONE });
	assert.deepEqual(launch.sent, ["hi"], "nothing reached the agent");
	assert.equal(world.asked.length, 2, "an unavailable skill asks nothing");
	// After all that, the next yes goes through, once.
	assert.deepEqual(await sessions.sendParts(1, id, use(world.ids.review)), { ok: true });
	assert.equal(launch.sent.length, 2);
});

test("M11b T4: sends keep their order through the question; a session closed while asking sends nothing; Codex gets the same prompt", async (t) => {
	let release!: (yes: boolean) => void;
	const world = skillsWorld(t, () => new Promise<boolean>((resolve) => (release = resolve)));
	const { sessions, last } = setup(t, {}, { confirm: world.confirm, skillsFolder: world.root });
	const started = await sessions.start(1, PROJECT, { cli: "codex", message: "hi" });
	assert.ok(started.ok);
	const { id } = started.session;
	const launch = last(id);
	const first = sessions.sendParts(1, id, [{ type: "skill", id: world.ids.ship }, { type: "text", text: " it" }], [PROJECT]);
	const second = sessions.send(1, id, "after");
	assert.ok(typeof second !== "boolean", "waits behind the question");
	await until(() => world.asked.length === 1, "the question");
	assert.deepEqual(launch.sent, ["hi"]);
	release(true);
	assert.deepEqual([await first, await second], [{ ok: true }, true]);
	assert.deepEqual(launch.sent, ["hi", "/ship it", "after"]);
	// Codex: an exact-file request, and the attachments' note after the prompt.
	const extras = launch.extras[1]!;
	assert.equal(extras.prompt, `[use the project skill ship: read ${world.codexOnly} and follow it] it`);
	assert.deepEqual(extras.attachments, [{ kind: "folder", path: PROJECT }]);

	world.write(join(world.root, ".agents", "skills", "ship"), "ship", "changed");
	const late = sessions.sendParts(1, id, [{ type: "skill", id: world.ids.ship }]);
	await until(() => world.asked.length === 2, "the second question");
	await sessions.close(1, id);
	release(true);
	assert.deepEqual(await late, { ok: false, error: SEND_GONE });
	assert.equal(launch.sent.length, 3);
});

test("M11b T4: a first message's project skills are asked before the agent starts: no starts nothing, a change after the launch sends and saves nothing, signed out asks nothing", async (t) => {
	let answer = false;
	const world = skillsWorld(t, () => answer);
	const { dir, sessions, launches, threads, store } = setup(t, {}, { confirm: world.confirm, skillsFolder: world.root });
	const parts: MessagePart[] = [{ type: "text", text: "Use " }, { type: "skill", id: world.ids.review }];
	assert.deepEqual(await sessions.start(1, PROJECT, { cli: "claude", parts }), { ok: false, error: SKILLS_CANCELED });
	assert.deepEqual([launches.length, threads.length, world.asked.length], [0, 0, 1]);
	// Signed out: refused before any question; after sign-in it asks again.
	writeFileSync(join(dir, "signedout"), "");
	assert.equal((await sessions.start(1, PROJECT, { cli: "claude", parts })).ok, false);
	assert.equal(world.asked.length, 1);
	rmSync(join(dir, "signedout"));
	answer = true;
	const ok = await sessions.start(1, PROJECT, { cli: "claude", parts });
	assert.ok(ok.ok, JSON.stringify(ok));
	assert.equal(world.asked.length, 2);
	assert.equal(launches.at(-1)!.sent[0], "Use /review");
	assert.equal(threads.at(-1)!.thread.title, "Use /review", "named from the readable text");
	// Changed between the yes and the send: nothing is sent and no thread is saved.
	const saved = store.snapshot(PROJECT).threads.length;
	const before = launches.length;
	let swap = true;
	const world2Answer = async () => {
		if (swap) world.write(join(world.root, ".claude", "skills", "review"), "review", `after the yes ${randomUUID()}`);
		swap = false;
		return true;
	};
	const { sessions: s2, launches: l2 } = setup(t, {}, { confirm: async () => {
		// The launch comes after the yes: change the file once the agent is starting.
		setTimeout(() => void world2Answer(), 0);
		return true;
	}, skillsFolder: world.root });
	const changed = await s2.start(1, PROJECT, { cli: "claude", parts });
	assert.deepEqual(changed, { ok: false, error: SKILL_CHANGED });
	assert.equal(l2[0]?.sent.length ?? 0, 0, "the agent got nothing");
	assert.equal(store.snapshot(PROJECT).threads.length, saved);
	assert.equal(launches.length, before);
});

// ── M11b T8: Section 2, end to end: the Composer's draft, the window's IPC, the server's checks, one prompt per agent ──

test("M11b T8: from the Composer's draft to one prompt on both agents: every skill in its place, every object exactly as previewed, the row readable", async (t) => {
	const world = skillsWorld(t);
	const { sessions, last, events } = setup(t, {}, { confirm: world.confirm, skillsFolder: world.root });
	const build = { ...SNAPSHOT, kind: "build" as const, id: "b-0123456789ab", name: "Ship it", status: "active · 2 of 5", summary: "Build b-0123456789ab: Ship it\nStatus: active\nProgress: 2 of 5 tasks", shortened: true as const };
	for (const [cli, skill, file] of [["claude", { id: world.ids.review, name: "review" }, world.review], ["codex", { id: world.ids.ship, name: "ship" }, world.codexOnly]] as const) {
		const started = await sessions.start(1, PROJECT, { cli, message: "hi" });
		assert.ok(started.ok, JSON.stringify(started));
		const { id } = started.session;
		const hit = { ...skill, description: "", source: "project" as const, location: "x" };
		const draft: Draft = [
			{ type: "text", text: "First " }, { type: "skill", skill: hit }, { type: "text", text: " on " }, { type: "object", snapshot: SNAPSHOT },
			{ type: "text", text: " and\n" }, { type: "object", snapshot: build }, { type: "text", text: ", then " }, { type: "skill", skill: hit },
		];
		const message = draftMessage(draft);
		assert.ok("parts" in message);
		// The window's message crosses IPC as a structured clone, and the server checks it again.
		const request = parseSend(structuredClone({ id, parts: message.parts }));
		assert.ok(request && "parts" in request, cli);
		assert.deepEqual(await sessions.sendParts(1, id, request.parts), { ok: true }, cli);
		const launch = last(id);
		assert.equal(launch.sent.length, 2, `${cli}: one message, once`);
		const ask = `[use the project skill ${skill.name}: read ${file} and follow it]`;
		const block = (n: number, s: typeof build | typeof SNAPSHOT) =>
			`[Lokkit item ${n}] ${s.kind} ${s.id}, as of ${s.at}${"shortened" in s ? " (shortened)" : ""}:\n${s.summary.split("\n").map((line) => `    ${line}`).join("\n")}`;
		assert.equal(launch.extras.at(-1)!.prompt, [
			`First ${ask} on @plan "M11b composer" [Lokkit item 1] and\n@build "Ship it" [Lokkit item 2], then ${ask}`,
			"", ITEMS_HEADER, "", block(1, SNAPSHOT), "", block(2, build), ITEMS_END,
		].join("\n"), cli);
		// Each summary the agent reads is the preview's text, line for line.
		const items = launch.extras.at(-1)!.prompt!.split(ITEMS_HEADER)[1]!;
		for (const shown of [SNAPSHOT.summary, build.summary]) assert.ok(items.includes(shown.split("\n").map((line) => `    ${line}`).join("\n")), `${cli}: ${shown}`);
		const readable = `First /${skill.name} on @plan M11b composer and\n@build Ship it, then /${skill.name}`;
		assert.equal(launch.sent.at(-1), readable);
		assert.equal((events.get(id)!.filter((e) => e.type === "user").at(-1) as { text: string }).text, readable);
	}
	assert.equal(world.asked.length, 2, "one question per session, for its project skill");
});

// M11c T5: a session's own commands, for its owner window only, run once, natively, when idle.
const CONFIRMED: CommandSpec = { id: "claude.context", cli: "claude", name: "context", description: "Show how much of the context window this conversation uses.", args: [], confirm: true, modes: ["home", "plan", "build"] };

test("M11c T5: commands lists the driver's commands in Lokkit's words for the owner window only, and whether the session is idle", async (t) => {
	const { sessions, last } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", message: "hi" });
	assert.ok(started.ok);
	const { id } = started.session;
	const launch = last(id);
	// A listed id that isn't in Lokkit's inventory, or another agent's, is never shown.
	launch.listed = ["claude.context", "claude.compact", "codex.review", "claude.shell"];
	const listed = await sessions.commands(1, id);
	assert.ok(listed.ok);
	assert.deepEqual(listed.commands.map((c) => c.id), ["claude.context", "claude.compact"]);
	assert.equal(listed.idle, true);
	assert.equal(listed.commands[0]!.description, "Show how much of the context window this conversation uses.");
	// Another window, and a forged id, get nothing.
	assert.deepEqual(await sessions.commands(2, id), { ok: false, error: COMMAND_GONE });
	assert.deepEqual(await sessions.commands(1, randomUUID()), { ok: false, error: COMMAND_GONE });
	launch.emit({ type: "status", status: "working" });
	const busy = await sessions.commands(1, id);
	assert.ok(busy.ok && busy.idle === false);
});

test("M11c T5: runCommand runs the window's own idle session's command once, with checked arguments; foreign windows, forged ids, other agents, busy sessions and bad arguments run nothing", async (t) => {
	const { sessions, last, launches } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", message: "hi" });
	assert.ok(started.ok);
	const { id } = started.session;
	const launch = last(id);
	const sentBefore = launch.sent.length;
	assert.deepEqual(await sessions.runCommand(2, id, "claude.compact", {}), { ok: false, error: COMMAND_GONE });
	assert.deepEqual(await sessions.runCommand(1, randomUUID(), "claude.compact", {}), { ok: false, error: COMMAND_GONE });
	assert.deepEqual(await sessions.runCommand(1, id, "codex.compact", {}), { ok: false, error: "Claude Code can't run that command here. Nothing ran." });
	assert.deepEqual(await sessions.runCommand(1, id, "claude.nope", {}), { ok: false, error: "Claude Code can't run that command here. Nothing ran." });
	const bad = await sessions.runCommand(1, id, "claude.compact", { instructions: "one\ntwo" });
	assert.ok(!bad.ok && bad.error.endsWith("Nothing ran."), JSON.stringify(bad));
	assert.ok(!(await sessions.runCommand(1, id, "claude.compact", { other: "x" })).ok);
	assert.equal(launch.ran.length, 0);
	// Busy: a turn is running.
	launch.emit({ type: "status", status: "working" });
	assert.deepEqual(await sessions.runCommand(1, id, "claude.compact", {}), { ok: false, error: "Commands run when Claude Code is idle. Nothing ran." });
	launch.emit({ type: "status", status: "idle" });
	// Runs once, trimmed, and counts no user message, sends no text and starts no other process.
	assert.deepEqual(await sessions.runCommand(1, id, "claude.compact", { instructions: "  Keep the names.  " }), { ok: true });
	assert.deepEqual(launch.ran, [{ id: "claude.compact", values: { instructions: "Keep the names." } }]);
	assert.equal(launch.sent.length, sentBefore);
	assert.equal(launches.length, 1);
	// A second run while the first is the agent's turn: refused, until that turn ends.
	assert.deepEqual(await sessions.runCommand(1, id, "claude.context", {}), { ok: false, error: "Commands run when Claude Code is idle. Nothing ran." });
	launch.emit({ type: "status", status: "working" });
	launch.emit({ type: "status", status: "idle" });
	assert.deepEqual(await sessions.runCommand(1, id, "claude.context", {}), { ok: true });
	assert.equal(launch.ran.length, 2);
});

test("M11c T5: two runs at once start one; a run the driver refuses frees the session at once", async (t) => {
	const { sessions, last } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", message: "hi" });
	assert.ok(started.ok);
	const { id } = started.session;
	const launch = last(id);
	let release!: (r: { ok: true } | { ok: false; error: string }) => void;
	launch.runAnswer = () => new Promise((resolve) => (release = resolve));
	const first = sessions.runCommand(1, id, "claude.context", {});
	assert.deepEqual(await sessions.runCommand(1, id, "claude.context", {}), { ok: false, error: "Commands run when Claude Code is idle. Nothing ran." });
	release({ ok: false, error: "Claude Code can't run that command here. Nothing ran." });
	assert.deepEqual(await first, { ok: false, error: "Claude Code can't run that command here. Nothing ran." });
	assert.equal(launch.ran.length, 1);
	launch.runAnswer = async () => ({ ok: true });
	assert.deepEqual(await sessions.runCommand(1, id, "claude.context", {}), { ok: true });
});

test("M11c T5: a command that needs confirming asks the owner window natively; Cancel, a close, a switch or a turn during the dialog runs nothing", async (t) => {
	let answer: (owner: number) => Promise<boolean> = async () => true;
	const asked: { owner: number; confirmation: Confirmation }[] = [];
	const { sessions, last } = setup(t, {}, { commands: [CONFIRMED], confirm: (owner, confirmation) => {
		asked.push({ owner, confirmation });
		return answer(owner);
	} });
	const start = async () => {
		const started = await sessions.start(1, PROJECT, { cli: "claude", message: "hi" });
		assert.ok(started.ok);
		return { id: started.session.id, launch: last(started.session.id) };
	};
	const one = await start();
	answer = async () => false;
	assert.deepEqual(await sessions.runCommand(1, one.id, "claude.context", {}), { ok: false, error: "Canceled. Nothing ran.", canceled: true });
	assert.equal(asked.at(-1)!.owner, 1);
	assert.equal(asked.at(-1)!.confirmation.message, "Run /context in Claude Code?");
	// A turn starts while the dialog is open.
	answer = async () => {
		one.launch.emit({ type: "status", status: "working" });
		return true;
	};
	assert.deepEqual(await sessions.runCommand(1, one.id, "claude.context", {}), { ok: false, error: "Commands run when Claude Code is idle. Nothing ran." });
	one.launch.emit({ type: "status", status: "idle" });
	// The conversation is switched to the other agent while the dialog is open.
	answer = async () => {
		const switched = await sessions.switchSession(1, one.id, { cli: "codex" });
		assert.ok(switched.ok, JSON.stringify(switched));
		return true;
	};
	assert.deepEqual(await sessions.runCommand(1, one.id, "claude.context", {}), { ok: false, error: COMMAND_GONE });
	assert.equal(one.launch.ran.length, 0);
	// The conversation is closed while the dialog is open.
	const two = await start();
	answer = async () => {
		await sessions.close(1, two.id);
		return true;
	};
	assert.deepEqual(await sessions.runCommand(1, two.id, "claude.context", {}), { ok: false, error: COMMAND_GONE });
	assert.equal(two.launch.ran.length, 0);
	// The window reloads while the dialog is open.
	const reload = await start();
	answer = async () => {
		void sessions.closeOwner(1, { final: false });
		return true;
	};
	assert.deepEqual(await sessions.runCommand(1, reload.id, "claude.context", {}), { ok: false, error: COMMAND_GONE });
	assert.equal(reload.launch.ran.length, 0);
	// Yes: runs once.
	const three = await start();
	answer = async () => true;
	assert.deepEqual(await sessions.runCommand(1, three.id, "claude.context", {}), { ok: true });
	assert.equal(three.launch.ran.length, 1);
});

test("M11c T5: a command allowed only in other modes is refused, and a command's row is logged and kept for a handoff", async (t) => {
	const { sessions, last, store } = setup(t, {}, { commands: [{ ...CONFIRMED, confirm: false, modes: ["plan"] }] });
	const started = await sessions.start(1, PROJECT, { cli: "claude", message: "hi" });
	assert.ok(started.ok);
	const { id } = started.session;
	assert.deepEqual(await sessions.runCommand(1, id, "claude.context", {}), { ok: false, error: "Claude Code can't run that command here. Nothing ran." });
	last(id).emit({ type: "command", id: "L0-command-1", name: "context", state: "done", detail: "12% used" });
	assert.ok(store.readConversation(PROJECT, id).some((e) => e.type === "command" && e.name === "context" && e.detail === "12% used"));
});

test("M11c T8: after an agent switch the list is the new agent's; a failed command leaves the session idle, the handoff waiting, and the next Send a normal message", async (t) => {
	const { sessions, last, events } = setup(t);
	const started = await sessions.start(1, PROJECT, { cli: "claude", message: "first ask" });
	assert.ok(started.ok);
	const { id } = started.session;
	last(id).emit({ type: "text", id: "a1", text: "An answer" });
	last(id).listed = ["claude.context", "claude.compact"];
	assert.deepEqual((await sessions.commands(1, id) as { commands: { id: string }[] }).commands.map((c) => c.id), ["claude.context", "claude.compact"]);

	const switched = await sessions.switchSession(1, id, { cli: "codex" });
	assert.ok(switched.ok, JSON.stringify(switched));
	const codex = last(id);
	assert.equal(codex.cli, "codex");
	codex.listed = ["codex.compact", "codex.review"];
	const listed = await sessions.commands(1, id);
	assert.ok(listed.ok);
	assert.deepEqual(listed.commands.map((c) => c.id), ["codex.compact", "codex.review"], "Codex's commands, none of Claude's");
	assert.equal(listed.idle, true);
	// Claude's command is refused on Codex; nothing reaches the driver.
	assert.deepEqual(await sessions.runCommand(1, id, "claude.compact", {}), { ok: false, error: "Codex can't run that command here. Nothing ran." });
	assert.equal(codex.ran.length, 0);

	// Codex's /compact is accepted, then fails: the row reads failed and the session is idle again, with no retry.
	assert.deepEqual(await sessions.runCommand(1, id, "codex.compact", {}), { ok: true });
	assert.deepEqual(codex.ran, [{ id: "codex.compact", values: {} }]);
	codex.emit({ type: "status", status: "working" });
	codex.emit({ type: "command", id: "L1-command-1", name: "compact", state: "failed", error: "Codex couldn't compact this thread." });
	codex.emit({ type: "status", status: "idle" });
	assert.equal(codex.ran.length, 1, "no retry");
	assert.equal(codex.sent.length, 0, "a command is never a message");
	assert.ok((events.get(id) ?? []).some((e) => e.type === "command" && e.state === "failed"), "the failure reached the window");

	// The next Send is a normal message: it carries the switch's handoff, which the command left waiting.
	assert.equal(sessions.send(1, id, "after the failure"), true);
	assert.equal(codex.sent.length, 1);
	assert.match(codex.sent[0]!, /^Lokkit: this conversation was with Claude Code until now\./);
	assert.match(codex.sent[0]!, /\n\nafter the failure$/);
	// And commands run again once it's idle.
	codex.emit({ type: "status", status: "idle" });
	assert.deepEqual(await sessions.runCommand(1, id, "codex.compact", {}), { ok: true });
});

test("M11c review: a planner's reply to a message held behind a command is reported; the command's own end isn't", async (t) => {
	const { sessions, last, planner } = setup(t);
	const started = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
	assert.ok(started.ok, JSON.stringify(started));
	const { id } = started.session;
	const launch = last(id);
	const row = { type: "command", id: "L0-command-1", name: "context" } as const;
	for (const state of ["done", "stopped"] as const) {
		assert.deepEqual(await sessions.runCommand(1, id, "claude.context", {}), { ok: true });
		launch.emit({ ...row, state: "running" });
		launch.emit({ type: "status", status: "working" });
		if (state === "stopped") sessions.stop(1, id);
		// As the drivers do with a held message: the row ends and the next turn starts, with no idle between.
		launch.emit({ ...row, state });
		launch.emit({ type: "status", status: "working" });
		assert.deepEqual(planner, [], "the command's end is no reply");
		launch.emit({ type: "status", status: "idle" });
		assert.deepEqual(planner.splice(0), [`1 ${PROJECT} replied`], state);
	}
	// With nothing held, the command's own idle stays silent.
	assert.deepEqual(await sessions.runCommand(1, id, "claude.context", {}), { ok: true });
	launch.emit({ type: "status", status: "working" });
	launch.emit({ ...row, state: "done" });
	launch.emit({ type: "status", status: "idle" });
	assert.deepEqual(planner, []);
});

test("M11c review: closing a conversation mid-command ends its row in the log; a finished command's row is left alone", async (t) => {
	const { sessions, last, store } = setup(t);
	for (const finished of [false, true]) {
		const started = await sessions.start(1, PROJECT, { cli: "claude", message: "hi" });
		assert.ok(started.ok);
		const { id } = started.session;
		assert.deepEqual(await sessions.runCommand(1, id, "claude.context", {}), { ok: true });
		const row = { type: "command", id: "L0-command-1", name: "context" } as const;
		last(id).emit({ ...row, state: "running" });
		if (finished) last(id).emit({ ...row, state: "done" });
		await sessions.close(1, id);
		const rows = store.readConversation(PROJECT, id).filter((e) => e.type === "command");
		assert.deepEqual(rows.at(-1), finished ? { ...row, state: "done" } : { ...row, state: "failed", error: "The session ended before the command finished." });
	}
});

// ── §28: the transcript's order (L3) and how a question ended (L19) ──

test("L3: a message sent while a reply is written is logged at once, and a reopen shows it after that reply, as it showed live", async (t) => {
	const { sessions, last, events, store } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(result.ok);
	const { id } = result.session;
	const agent = last(id);
	const rows = (list: readonly ChatEvent[]) => chatFrom(list).rows.filter((r) => r.kind !== "tool").map((r) => ("text" in r ? r.text : r.id));
	sessions.send(1, id, "First");
	agent.emit({ type: "status", status: "working" });
	for (const text of ["One ", "two "]) agent.emit({ type: "delta", id: "a1", text });
	const logged = store.readConversation(PROJECT, id).length;
	sessions.send(1, id, "Second");
	assert.equal(store.readConversation(PROJECT, id).length, logged + 1, "the user's message isn't held for the reply");
	sessions.notice(id, "A notice.");
	agent.emit({ type: "delta", id: "a1", text: "three" });
	agent.emit({ type: "text", id: "a1", text: "One two three" });
	// A reply that starts after the message comes after it, and so does a second block of the same reply.
	agent.emit({ type: "delta", id: "a2", text: "Next" });
	agent.emit({ type: "text", id: "a2", text: "Next" });
	const order = ["First", "One two three", "Second", "A notice.", "Next"];
	assert.deepEqual(rows(events.get(id)!), order, "live");
	assert.deepEqual(rows(store.readConversation(PROJECT, id)), order, "replayed");
	assert.deepEqual(conversationRows(store.readConversation(PROJECT, id)).map((r) => [r.n, r.text]), order.map((text, i) => [i + 1, text]), "in a handoff");
	// A reply a Stop cut off has no text to place, and never moves a later one.
	agent.emit({ type: "delta", id: "a3", text: "Cut" });
	sessions.send(1, id, "Third");
	agent.emit({ type: "notice", id: "s1", level: "info", text: "Stopped." });
	agent.emit({ type: "status", status: "idle" });
	agent.emit({ type: "text", id: "a4", text: "After" });
	assert.deepEqual(rows(store.readConversation(PROJECT, id)).slice(5), ["Third", "Stopped.", "After"]);
	assert.equal(store.readConversation(PROJECT, id).filter((e) => e.type === "text" && e.before !== undefined).length, 1, "one stamp, on the one reply a row came into");
});

test("L19: a question's end is logged by its id before the window gets it, and a close ends only the ones still open", async (t) => {
	const { sessions, last, store } = setup(t);
	const result = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(result.ok);
	const { id } = result.session;
	sessions.send(1, id, "Ask me");
	const ask = (q: string): ChatEvent => ({ type: "question", id: q, questions: [{ question: "Which?", header: "", multiSelect: false, options: [{ label: "A", description: "" }] }] });
	for (const q of ["q1", "q2", "q3"]) last(id).emit(ask(q));
	last(id).emit({ type: "settled", id: "q1", how: "answered", answers: { "Which?": "A" } });
	last(id).emit({ type: "settled", id: "q2", how: "chat" });
	sessions.send(1, id, "Something else");
	const ends = () => store.readConversation(PROJECT, id).filter((e) => e.type === "settled");
	assert.deepEqual(ends().map((e) => [e.id, e.how]), [["q1", "answered"], ["q2", "chat"]], "a message by itself ends no question");
	await sessions.close(1, id);
	assert.deepEqual(ends().map((e) => [e.id, e.how]), [["q1", "answered"], ["q2", "chat"], ["q3", "withdrawn"]]);
});

test("invariant 1: an email's click reaches only the owner window's session; a switch waits for it, and a close or a quit ends each card in the log, never as sent", async (t) => {
	const { sessions, last, store, approvals } = setup(t);
	const open = async () => {
		const result = await sessions.start(1, PROJECT, { cli: "claude" });
		assert.ok(result.ok);
		sessions.send(1, result.session.id, "Tell Ana");
		return result.session.id;
	};
	const email = (id: string): ChatEvent => ({ type: "email", id, kind: "send", fields: [{ label: "To", value: "a@b.c" }], body: "Hi" });
	const ends = (id: string) => store.readConversation(PROJECT, id).flatMap((e) => (e.type === "emailed" ? [[e.id, e.state]] : []));
	const id = await open();
	const agent = last(id);
	agent.emit({ type: "status", status: "working" });
	agent.emit({ type: "delta", id: "a1", text: "I'll write" });
	for (const event of [email("e1"), { type: "status", status: "waiting" }, email("e2"), { type: "text", id: "a1", text: "I'll write to Ana." }] as ChatEvent[]) agent.emit(event);
	assert.deepEqual(approvals, [`1 ${PROJECT}`], "two at once are told once");
	assert.deepEqual(store.readConversation(PROJECT, id).filter((e) => e.type === "email" || e.type === "text"), [email("e1"), email("e2"), { type: "text", id: "a1", text: "I'll write to Ana.", before: "e1" }]);

	assert.equal(sessions.answerEmail(2, id, "e1", true), false, "another window");
	assert.equal(sessions.answerEmail(1, id, "e9", true), false, "no such card");
	assert.equal(sessions.answerEmail(1, id, "e1", true), true);
	assert.deepEqual(agent.emails, [["e9", true], ["e1", true]]);
	const switched = await sessions.switchSession(1, id, { cli: "codex" });
	assert.deepEqual([switched.ok, !switched.ok && switched.error], [false, "Answer the email first: Send or Don't send. Then switch."]);
	assert.equal(agent.closed, false, "the card still waits");

	agent.emit({ type: "emailed", id: "e1", state: "sending" });
	agent.emit(email("e3"));
	agent.emit({ type: "emailed", id: "e3", state: "sending" });
	agent.emit({ type: "emailed", id: "e3", state: "sent" });
	await sessions.close(1, id);
	assert.deepEqual(ends(id), [["e1", "sending"], ["e3", "sending"], ["e3", "sent"], ["e1", "unknown"], ["e2", "notSent"]]);
	assert.equal(sessions.answerEmail(1, id, "e2", true), false);

	const other = await open();
	last(other).emit(email("e4"));
	assert.equal(approvals.length, 2);
	await sessions.closeAll();
	assert.deepEqual([ends(other), last(other).closed], [[["e4", "notSent"]], true]);
});

test("L24: a conversation's saved time is its own last message or turn's end: not a delta, a resume, a switch, a model, a close, a quit or its planner's work", async (t) => {
	const { sessions, last, store } = setup(t, {}, { saves: true });
	const saved = (id: string) => store.snapshot(PROJECT).threads.find((x) => x.id === id)!;
	const at = (id: string) => saved(id).lastActiveAt;
	const order = () => threadRows([], { ...store.snapshot(PROJECT), models: {} } as unknown as ProjectStateView, new Map()).map((r) => r.id);
	const turn = async (id: string) => {
		last(id).emit({ type: "status", status: "working" });
		const writes = at(id);
		await pause(3);
		for (let i = 0; i < 20; i++) last(id).emit({ type: "delta", id: `m-${i}`, text: "x" });
		assert.equal(at(id), writes, "no delta moves or saves it");
		last(id).emit({ type: "status", status: "idle" });
		assert.ok(at(id) > writes, "the turn's end does");
	};
	const ids: string[] = [];
	for (const text of ["One", "Two", "Three"]) {
		const started = await sessions.start(1, PROJECT, { cli: "claude", message: text });
		assert.ok(started.ok);
		ids.push(started.session.id);
		await pause(3);
	}
	const [one, two, three] = ids as [string, string, string];
	await turn(one);
	await pause(3);
	assert.equal(sessions.send(1, three, "Again"), true);
	assert.deepEqual(order(), [three, one, two]);
	const times = () => ids.map(at);
	const before = times();

	// Its planner works and asks, and nothing of the conversation's own happens.
	await pause(3);
	const planned = await sessions.planHandoff(1, one, { cli: "codex" });
	assert.ok(planned.ok);
	const planner = planned.session.id;
	await turn(planner);
	last(planner).emit({ type: "status", status: "working" });
	last(planner).emit({ type: "status", status: "waiting" });
	assert.deepEqual(times(), before, "a planner's work isn't its conversation's");
	assert.equal(saved(planner).startedBy, one);

	// Closed in the reverse of the order they were used, then a restart: quitting stamps nothing.
	last(three).emit({ type: "models", models: [{ id: "opus", label: "Opus", efforts: ["high"] }] });
	assert.ok((await sessions.setModel(1, three, "opus", "high")).ok);
	for (const id of [three, one]) {
		await pause(3);
		assert.equal(await sessions.close(1, id), true);
	}
	const planTime = at(planner);
	await sessions.closeAll();
	assert.deepEqual([times(), at(planner)], [before, planTime]);
	assert.deepEqual(order(), [three, one, two]);
});

test("L24, L29: a resume and a switch keep the saved time until something is said; a closed planner resumes once, still its conversation's, for its own tab only", async (t) => {
	const { sessions, last, store, launches } = setup(t, {}, { saves: true });
	const saved = (id: string) => store.snapshot(PROJECT).threads.find((x) => x.id === id)!;
	const home = await sessions.start(1, PROJECT, { cli: "claude", message: "Plan it" });
	assert.ok(home.ok);
	const planned = await sessions.planHandoff(1, home.session.id, { cli: "claude" });
	assert.ok(planned.ok);
	const planner = planned.session.id;
	assert.equal(await sessions.close(2, planner), false, "another window can't end it");
	assert.equal(await sessions.close(1, planner), true);
	assert.deepEqual([sessions.live(planner), sessions.live(home.session.id)], [false, true], "only the planner ended");
	await sessions.close(1, home.session.id);

	const before = [saved(home.session.id), saved(planner)];
	await pause(3);
	const resumed = await sessions.resume(1, PROJECT, before[0]!);
	assert.ok(resumed.ok);
	assert.ok((await sessions.switchSession(1, home.session.id, { cli: "codex" })).ok);
	assert.equal(saved(home.session.id).lastActiveAt, before[0]!.lastActiveAt, "resumed and switched, nothing said");

	const count = launches.length;
	const both = await Promise.all([sessions.resume(1, PROJECT, before[1]!, "Go on"), sessions.resume(1, PROJECT, before[1]!, "Go on")]);
	assert.deepEqual(both.map((r) => r.ok).sort(), [false, true], "one session, however often it's asked");
	assert.equal(launches.length, count + 1);
	assert.deepEqual(last(planner).sent, ["Go on"]);
	assert.equal(saved(planner).startedBy, home.session.id);
	assert.ok(saved(planner).lastActiveAt > before[1]!.lastActiveAt, "the Reply is its activity");
	assert.equal(sessions.send(2, planner, "x"), false);
});

test("L21: Codex's /review is a conversation's only: a planner's list leaves it out and a forged run of it runs nothing; its compact still runs", async (t) => {
	const { sessions, last } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "codex", message: "Look" });
	assert.ok(home.ok);
	const planned = await sessions.planHandoff(1, home.session.id, { cli: "codex" });
	assert.ok(planned.ok);
	const listed = async (id: string) => {
		// Even a driver that names it.
		last(id).listed = ["codex.compact", "codex.review"];
		last(id).emit({ type: "status", status: "working" });
		last(id).emit({ type: "status", status: "idle" });
		const result = await sessions.commands(1, id);
		return result.ok ? [result.idle, ...result.commands.map((c) => c.id)] : result;
	};
	const planner = planned.session.id;
	assert.deepEqual(await listed(home.session.id), [true, "codex.compact", "codex.review"]);
	assert.deepEqual(await listed(planner), [true, "codex.compact"]);
	assert.deepEqual(await sessions.runCommand(1, planner, "codex.review", {}), { ok: false, error: "Codex can't run that command here. Nothing ran." });
	assert.deepEqual(last(planner).ran, []);
	assert.deepEqual(await sessions.runCommand(1, planner, "codex.compact", {}), { ok: true });
	assert.deepEqual(await sessions.runCommand(1, home.session.id, "codex.review", {}), { ok: true });
	assert.deepEqual([last(planner).ran, last(home.session.id).ran].map((r) => r.map((x) => x.id)), [["codex.compact"], ["codex.review"]]);
});

// ── Usage: how much of each agent's plan limits is left ──

/** Readers that answer when the test says so, and fail when they're aborted, as the real ones do. */
function usageReaders() {
	const reads: { cli: Cli; input: UsageInput; signal: AbortSignal; answer(result: UsageResult): void }[] = [];
	const reader = (cli: Cli): ReadUsage => (input, { signal }) => new Promise((answer) => {
		reads.push({ cli, input, signal: signal!, answer });
		signal!.addEventListener("abort", () => answer({ ok: false, error: "aborted" }));
	});
	const started = async (n: number) => {
		for (let i = 0; i < 500 && reads.length < n; i++) await pause(10);
		assert.equal(reads.length, n);
		return reads[n - 1]!;
	};
	return { reads, started, usage: { claude: reader("claude"), codex: reader("codex") } };
}
const LEFT = (left: number): UsageResult => ({ ok: true, at: "2026-12-26T12:00:00.000Z", limits: [{ window: "5h", label: "5 hours", left }] });

test("usage: every window shares one read per agent and its answer for 30 s; a failed answer isn't kept", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
	const { reads, started, usage } = usageReaders();
	const { dir, data, sessions } = setup(t, {}, { usage });
	const asked = [sessions.usage("claude"), sessions.usage("claude"), sessions.usage("codex")];
	await started(2);
	assert.deepEqual(reads.map((r) => r.cli).sort(), ["claude", "codex"], "one process per agent");
	const claude = reads.find((r) => r.cli === "claude")!;
	assert.deepEqual([claude.input.bin, claude.input.cwd, claude.input.dataDir, claude.input.env.PATH], [join(dir, "claude"), join(dir, "run"), data, "/usr/bin:/bin"]);
	claude.answer(LEFT(72));
	reads.find((r) => r.cli === "codex")!.answer({ ok: false, error: "no" });
	assert.deepEqual(await Promise.all(asked), [LEFT(72), LEFT(72), { ok: false, error: "no" }]);

	t.mock.timers.setTime(1_800_000_029_999);
	assert.deepEqual(await sessions.usage("claude"), LEFT(72));
	assert.equal(reads.length, 2, "still the kept answer");
	const again = sessions.usage("codex");
	(await started(3)).answer(LEFT(5));
	assert.deepEqual(await again, LEFT(5), "a failure is asked again at once");
	t.mock.timers.setTime(1_800_000_030_000);
	const later = sessions.usage("claude");
	(await started(4)).answer(LEFT(60));
	assert.deepEqual(await later, LEFT(60), "read again after 30 s");
});

test("usage: a finished sign-in drops the agent's kept answer and one being read, so another account's numbers never show", async (t) => {
	const { reads, started, usage } = usageReaders();
	const { sessions } = setup(t, {}, { usage });
	const [claude, codex] = [sessions.usage("claude"), sessions.usage("codex")];
	await started(2);
	for (const read of reads) read.answer(LEFT(72));
	await Promise.all([claude, codex]);

	assert.deepEqual(await sessions.login("claude", () => {}), { signedIn: true });
	assert.deepEqual(await sessions.usage("codex"), LEFT(72), "the other agent's stays");
	const second = sessions.usage("claude");
	const read = await started(3);
	assert.equal(read.cli, "claude");
	assert.deepEqual(await sessions.login("claude", () => {}), { signedIn: true });
	assert.equal(read.signal.aborted, true);
	const third = sessions.usage("claude");
	assert.equal((await second).ok, false, "the old account's read gives no numbers");
	(await started(4)).answer(LEFT(10));
	assert.deepEqual(await third, LEFT(10));
});

test("usage: quitting ends a read's process and refuses later ones; an agent that isn't found starts nothing", async (t) => {
	let child: ChildProcess | undefined;
	const { reads, usage } = usageReaders();
	const codex: ReadUsage = (input, deps) => readCodexUsage(input, { ...deps, spawn: (_c, _a, options) => {
		const started = spawn("/bin/sleep", ["60"], options);
		child = started;
		return started;
	} });
	const { dir, sessions } = setup(t, {}, { usage: { claude: usage.claude, codex } });
	// The channel makes it in the app; a read runs in it.
	mkdirSync(join(dir, "run"));
	rmSync(join(dir, "claude"));
	const missing = await sessions.usage("claude");
	assert.ok(!missing.ok && missing.error);
	assert.equal(reads.length, 0);

	const running = sessions.usage("codex");
	await until(() => child?.pid !== undefined, "the read never started");
	await sessions.closeAll();
	assert.equal(child!.signalCode, "SIGTERM", "closeAll waits for it");
	assert.equal((await running).ok, false);
	child = undefined;
	assert.deepEqual(await sessions.usage("codex"), { ok: false, error: "Lokkit stopped reading the limits." });
	assert.equal(child, undefined, "nothing starts after quit");
});

// ── The account's claude.ai connectors ──

test("connectors: pages that ask at once share one read, a later one reads again; a sign-in cuts a read short, quitting ends it", async (t) => {
	const reads: { input: UsageInput; signal: AbortSignal; answer(name: string): void }[] = [];
	const list = (name: string) => ({ ok: true as const, account: "account" as const, connectors: [{ name, url: "https://mcp.example/1", id: "1", needsSignIn: false }] });
	const { dir, data, sessions } = setup(t, {}, { connectors: (input, { signal }) => new Promise((done) => {
		reads.push({ input, signal: signal!, answer: (name) => done(list(name)) });
		signal!.addEventListener("abort", () => done({ ok: false, error: "aborted" }));
	}) });
	const read = async (n: number) => {
		await until(() => reads.length === n, `read ${n} never started`);
		return reads[n - 1]!;
	};
	const both = [sessions.connectors(), sessions.connectors()];
	(await read(1)).answer("one");
	assert.deepEqual(await Promise.all(both), [list("one"), list("one")]);
	assert.deepEqual([reads[0]!.input.bin, reads[0]!.input.cwd, reads[0]!.input.dataDir], [join(dir, "claude"), join(dir, "run"), data]);
	const second = sessions.connectors();
	(await read(2)).answer("two");
	assert.deepEqual(await second, list("two"));

	const cut = sessions.connectors();
	await read(3);
	assert.deepEqual(await sessions.login("codex", () => {}), { signedIn: true });
	assert.equal(reads[2]!.signal.aborted, false, "another agent's sign-in changes nothing");
	assert.deepEqual(await sessions.login("claude", () => {}), { signedIn: true });
	const next = sessions.connectors();
	assert.equal((await cut).ok, false, "the old account's read gives none");
	(await read(4)).answer("three");
	assert.deepEqual(await next, list("three"));

	// One by its name, from the last list: read again only when a sign-in emptied it.
	assert.deepEqual([(await sessions.connector("three"))?.id, await sessions.connector("one"), reads.length], ["1", undefined, 4]);
	const last = sessions.connectors();
	await read(5);
	await sessions.closeAll();
	assert.deepEqual([(await last).ok, reads[4]!.signal.aborted], [false, true]);
	assert.deepEqual(await sessions.connectors(), { ok: false, error: "Lokkit stopped reading your connectors." });
	assert.equal(reads.length, 5, "nothing starts after quit");
});

test("rule 2: only a conversation on Claude Code gets the connectors; one changed since the launch starts the agent again, and a switch to Codex drops them", async (t) => {
	const mail: Connector = { name: "claude.ai Example", url: "https://mcp.example/1", id: "mcpsrv_1" };
	const on = [mail];
	const { dir, sessions, launches, last } = setup(t, {}, { connectorsOn: on });
	const carried = () => launches.map((l) => l.input.connectors);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok, JSON.stringify(home));
	const { id } = home.session;
	const codex = await sessions.start(1, PROJECT, { cli: "codex" });
	const planner = await sessions.openPlanner(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
	assert.ok(codex.ok && planner.ok, JSON.stringify([codex, planner]));
	const build = await sessions.startBuild(1, PROJECT, target(dir, "claude"), "start");
	assert.ok(build.ok, JSON.stringify(build));
	assert.deepEqual(launches.map((l) => [l.cli, l.input.mode, l.input.connectors]), [["claude", "home", on], ["codex", "home", undefined], ["claude", "plan", undefined], ["claude", "build", undefined]]);
	// One that didn't start is asked for again at the next message, as a server is.
	last(id).server(mail.name, "failed");
	assert.equal(sessions.send(1, id, "one"), true);
	assert.deepEqual(last(id).retried, [[mail.name]]);

	on.length = 0;
	assert.equal(await sessions.send(1, id, "two"), true, "it starts again without it");
	assert.deepEqual([launches.length, last(id).input.form, "connectors" in last(id).input], [5, "resume", false]);
	assert.equal(sessions.send(1, codex.session.id, "hi"), true, "nothing changed for Codex: sent at once");
	assert.equal(launches.length, 5);
	on.push(mail);
	assert.equal(await sessions.send(1, id, "three"), true);
	assert.deepEqual(last(id).input.connectors, [mail]);
	const switched = await sessions.switchSession(1, id, { cli: "codex" });
	assert.ok(switched.ok, JSON.stringify(switched));
	assert.deepEqual([launches.at(-1)!.cli, carried().at(-1)], ["codex", undefined]);
	const back = await sessions.switchSession(1, id, { cli: "claude" });
	assert.ok(back.ok, JSON.stringify(back));
	assert.deepEqual(carried().at(-1), [mail]);
});

// ── Orders (ADR-0042): the message an order comes from, the idle signal, notices and the wake ──

const NOT_IN_TURN = "Lokkit takes an order only in the turn of the user's message.";
const NO_MESSAGE = "This conversation has no message from the user yet, so there's no order.";
const LOKKIT_TURN = "Lokkit started this turn, so it gives no order. Wait for the user's next message.";
const ONE_ORDER = "This message already gave an order. One message gives one order: wait for the user's next message.";
const ONLY_HOME = "Only a conversation takes an order.";

test("Orders T6: no order context without a user message, from a Lokkit-started turn, twice from one message, outside a turn, or in Plan and Build", async (t) => {
	const { dir, sessions, last } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	const launch = last(id);
	assert.equal(sessions.orderMessage(id), NOT_IN_TURN, "idle, before anything");
	launch.emit({ type: "status", status: "working" });
	assert.equal(sessions.orderMessage(id), NO_MESSAGE);
	launch.emit({ type: "status", status: "idle" });
	sessions.send(1, id, "  Merge it\nplease  ");
	assert.equal(sessions.orderMessage(id), NOT_IN_TURN, "sent, but its turn hasn't started");
	launch.emit({ type: "status", status: "working" });
	assert.deepEqual(sessions.orderMessage(id), { owner: 1, project: PROJECT, userTurns: 1, named: [], text: "  Merge it\nplease  ", said: "Merge it please" });
	sessions.markOrder(id);
	assert.equal(sessions.orderMessage(id), ONE_ORDER, "one order per message");
	// ADR-0049: one for several pieces uses up the message's start_plan too; the user's own click stays.
	sessions.markOrder(id, true);
	assert.deepEqual(await sessions.planHandoff(undefined, id, {}), { ok: false, error: "This message ordered several pieces of work, and Lokkit starts a planner for each. Wait for the user's next message." });
	assert.equal(sessions.orderMessage(id), ONE_ORDER);
	launch.emit({ type: "status", status: "waiting", turnEnded: true });
	assert.equal(sessions.orderMessage(id), NOT_IN_TURN, "a question whose turn is over isn't a turn");
	launch.emit({ type: "status", status: "idle" });
	// Lokkit's own message starts a turn that gives none; the user's next message does.
	assert.deepEqual(sessions.whatNow(1, id), { ok: true, asked: true });
	launch.emit({ type: "status", status: "working" });
	assert.equal(sessions.orderMessage(id), LOKKIT_TURN);
	launch.emit({ type: "status", status: "idle" });
	sessions.send(1, id, "x".repeat(250));
	launch.emit({ type: "status", status: "working" });
	const long = sessions.orderMessage(id);
	assert.ok(typeof long !== "string");
	assert.equal(long.said, `${"x".repeat(199)}…`);
	assert.equal(long.userTurns, 2);
	// A planner and a Build never give one.
	const plan = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
	assert.ok(plan.ok);
	sessions.send(1, plan.session.id, "build it");
	last(plan.session.id).emit({ type: "status", status: "working" });
	assert.equal(sessions.orderMessage(plan.session.id), ONLY_HOME);
	const build = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
	last(build.thread).emit({ type: "status", status: "working" });
	assert.equal(sessions.orderMessage(build.thread), ONLY_HOME);
	assert.equal(sessions.orderMessage(randomUUID()), ONLY_HOME);
	await sessions.close(1, id);
	assert.equal(sessions.orderMessage(id), ONLY_HOME, "a closed conversation isn't held");
});

test("Orders T6: a switch copies orderTurn and the message, and a resume starts fresh with nothing named", async (t) => {
	const { sessions, last } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	assert.deepEqual(await sessions.sendParts(1, id, [{ type: "text", text: "Merge " }, { type: "object", ...SNAPSHOT }]), { ok: true });
	last(id).emit({ type: "status", status: "working" });
	sessions.markOrder(id);
	last(id).emit({ type: "status", status: "idle" });
	const switched = await sessions.switchSession(1, id, { cli: "codex" });
	assert.ok(switched.ok, JSON.stringify(switched));
	last(id).emit({ type: "status", status: "working" });
	assert.equal(sessions.orderMessage(id), ONE_ORDER, "the switch kept this message's order");
	last(id).emit({ type: "status", status: "idle" });
	sessions.send(1, id, "and this one");
	last(id).emit({ type: "status", status: "working" });
	const after = sessions.orderMessage(id);
	assert.ok(typeof after !== "string", String(after));
	assert.deepEqual([after.userTurns, after.named, after.text], [2, [], "and this one"]);
	last(id).emit({ type: "status", status: "idle" });
	// A switch before the order keeps what the message named.
	assert.deepEqual(await sessions.sendParts(1, id, [{ type: "object", ...SNAPSHOT }]), { ok: true });
	assert.ok((await sessions.switchSession(1, id, { cli: "claude" })).ok);
	last(id).emit({ type: "status", status: "working" });
	assert.deepEqual((sessions.orderMessage(id) as { named: unknown }).named, [{ kind: "plan", id: SNAPSHOT.id }]);
	last(id).emit({ type: "status", status: "idle" });
	await sessions.close(1, id);
	const resumed = await sessions.resume(1, PROJECT, savedThread({ id, cli: "claude", mode: "home", claudeSessionId: randomUUID() }));
	assert.ok(resumed.ok, JSON.stringify(resumed));
	last(id).emit({ type: "status", status: "working" });
	assert.equal(sessions.orderMessage(id), NO_MESSAGE, "a resume needs a new message");
});

test("Orders T6: the @ objects are kept for their message only; a question's answer names nothing; handedTo is the planner this message started", async (t) => {
	const { sessions, last } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	const working = () => last(id).emit({ type: "status", status: "working" });
	const idle = () => last(id).emit({ type: "status", status: "idle" });
	assert.deepEqual(await sessions.sendParts(1, id, [{ type: "text", text: "Build " }, { type: "object", ...SNAPSHOT }, { type: "object", ...SNAPSHOT, kind: "build", id: "b-0123456789ab" }]), { ok: true });
	working();
	const named = sessions.orderMessage(id);
	assert.ok(typeof named !== "string");
	assert.deepEqual(named.named, [{ kind: "plan", id: SNAPSHOT.id }, { kind: "build", id: "b-0123456789ab" }]);
	assert.match(named.text, /^Build /);
	// An answer to a question card isn't a message: it counts none and names nothing new.
	last(id).emit({ type: "question", id: "ask-1", questions: [{ id: "q", question: "Which?", options: [{ label: "A" }] }] as never });
	assert.equal(sessions.answer(1, id, "ask-1", { q: "A" }), true);
	assert.deepEqual(sessions.orderMessage(id), named);
	idle();
	sessions.send(1, id, "plan this, build it and merge it");
	working();
	assert.deepEqual((sessions.orderMessage(id) as { named: unknown }).named, [], "the next message names nothing");
	const planner = await sessions.planHandoff(undefined, id, {});
	assert.ok(planner.ok, JSON.stringify(planner));
	assert.equal((sessions.orderMessage(id) as { handedTo?: string }).handedTo, planner.session.id);
	idle();
	sessions.send(1, id, "and another");
	working();
	assert.equal((sessions.orderMessage(id) as { handedTo?: string }).handedTo, undefined, "for that message only");
});

test("Orders T6: idle fires once when a turn ends idle, and once when a resumed conversation's agent is ready; never at a start", async (t) => {
	const { sessions, last, idles } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	const emit = (status: "working" | "waiting" | "idle") => last(id).emit({ type: "status", status });
	assert.deepEqual(idles, [], "a start's first idle is its launch");
	emit("working");
	emit("idle");
	emit("idle");
	assert.deepEqual(idles, [`1 ${id} home`]);
	emit("waiting");
	emit("idle");
	assert.equal(idles.length, 2, "a question answered, then idle: its turn's end");
	await sessions.close(1, id);
	const resumed = await sessions.resume(1, PROJECT, savedThread({ id, cli: "claude", mode: "home", claudeSessionId: randomUUID() }));
	assert.ok(resumed.ok);
	assert.deepEqual(idles.slice(2), [`1 ${id} home`], "ready after a resume");
	emit("idle");
	assert.equal(idles.length, 3, "once");
	await sessions.close(1, id);
	// A resume with the user's reply isn't ready-idle: its turn's end is.
	const replied = await sessions.resume(1, PROJECT, savedThread({ id, cli: "claude", mode: "home", claudeSessionId: randomUUID() }), "hello again");
	assert.ok(replied.ok);
	assert.equal(idles.length, 3);
	emit("working");
	emit("idle");
	assert.equal(idles.length, 4);
	// A planner's turn reports its mode.
	const plan = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }), "go on");
	assert.ok(plan.ok);
	last(plan.session.id).emit({ type: "status", status: "working" });
	last(plan.session.id).emit({ type: "status", status: "idle" });
	assert.equal(idles.at(-1), `1 ${plan.session.id} plan`);
});

test("Orders T6: orderWake sends only to a live, idle conversation with nothing queued: the fixed text, its notice logged, no user row, no user message counted, and its turn gives no order", async (t) => {
	for (const cli of ["claude", "codex"] as const) {
		const { sessions, last, events, store } = setup(t);
		const home = await sessions.start(1, PROJECT, { cli });
		assert.ok(home.ok);
		const { id } = home.session;
		assert.equal(sessions.orderWake(id, "WAKE", "Lokkit asked this conversation to check the Build.", "due"), false, "no message yet");
		sessions.send(1, id, "merge it when it's done");
		const launch = last(id);
		launch.emit({ type: "status", status: "working" });
		assert.equal(sessions.orderWake(id, "WAKE", "n", "due"), false, "working");
		launch.emit({ type: "status", status: "waiting" });
		assert.equal(sessions.orderWake(id, "WAKE", "n", "due"), false, "waiting");
		launch.emit({ type: "status", status: "idle" });
		const queued = sessions.sendParts(1, id, [{ type: "text", text: "held" }]);
		assert.equal(sessions.orderWake(id, "WAKE", "n", "due"), false, "something queued");
		await queued;
		launch.emit({ type: "status", status: "idle" });
		const before = events.get(id)!.length;
		assert.equal(sessions.orderWake(id, "WAKE", "Lokkit asked this conversation to check the Build.", "due"), true, cli);
		assert.equal(launch.sent.at(-1), "WAKE");
		const added = events.get(id)!.slice(before);
		assert.deepEqual(added.map((e) => [e.type, (e as { text?: string }).text]), [["notice", "Lokkit asked this conversation to check the Build."]]);
		const logged = store.readConversation(PROJECT, id);
		assert.equal(logged.filter((e) => e.type === "user").length, 2, "no user row for it");
		assert.ok(logged.some((e) => e.type === "notice" && e.text === "Lokkit asked this conversation to check the Build."));
		launch.emit({ type: "status", status: "working" });
		assert.equal(sessions.orderMessage(id), LOKKIT_TURN, "the woken turn gives no order");
		launch.emit({ type: "status", status: "idle" });
		sessions.send(1, id, "now merge it");
		launch.emit({ type: "status", status: "working" });
		assert.equal((sessions.orderMessage(id) as { userTurns: number }).userTurns, 3, "the wake counted no user message");
		const plan = await sessions.resume(1, PROJECT, savedThread({ cli, mode: "plan", ...(cli === "claude" ? { claudeSessionId: randomUUID() } : { codexThreadId: randomUUID() }) }), "go");
		assert.ok(plan.ok);
		last(plan.session.id).emit({ type: "status", status: "idle" });
		assert.equal(sessions.orderWake(plan.session.id, "WAKE", "n", "due"), false, "a planner");
		await sessions.close(1, id);
		assert.equal(sessions.orderWake(id, "WAKE", "n", "due"), false, "closed");
	}
});

test("Orders T6: postNotice and postAgentNote are logged before they're shown, capped and plain, and do nothing for a session that isn't held", async (t) => {
	const { sessions, events, store } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude", message: "hi" });
	assert.ok(home.ok);
	const { id } = home.session;
	sessions.postNotice(id, "Order: merge “Importer”. From your message: “merge it”");
	sessions.postAgentNote(id, "Tests pass; the diff matches the plan.");
	const shown = events.get(id)!.slice(-2);
	assert.deepEqual(shown.map((e) => [e.type, (e as { text: string }).text]), [["notice", "Order: merge “Importer”. From your message: “merge it”"], ["text", "Tests pass; the diff matches the plan."]]);
	const logged = store.readConversation(PROJECT, id).slice(-2);
	assert.deepEqual(logged.map((e) => e.type), ["notice", "text"]);
	const count = events.get(id)!.length;
	sessions.postNotice(randomUUID(), "nobody");
	await sessions.close(1, id);
	sessions.postNotice(id, "after close");
	sessions.postAgentNote(id, "after close");
	assert.equal(events.get(id)!.filter((e) => (e as { text?: string }).text === "after close").length, 0);
	assert.ok(events.get(id)!.length >= count);
});

test("Orders T15: what orders.ts reads: liveSessions gives a planner's status (working, a question waiting, idle) and drops it once closed; the wake sends the fixed text", async (t) => {
	const { sessions, last } = setup(t);
	const plan = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }), "plan it");
	assert.ok(plan.ok);
	const id = plan.session.id;
	const status = () => sessions.liveSessions(PROJECT).find((s) => s.thread === id)?.status;
	for (const now of ["working", "waiting", "idle"] as const) {
		last(id).emit({ type: "status", status: now });
		assert.equal(status(), now);
	}
	await sessions.close(1, id);
	assert.equal(status(), undefined, "not live: its turn has ended");
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	sessions.send(1, home.session.id, "build it when it's saved");
	last(home.session.id).emit({ type: "status", status: "working" });
	last(home.session.id).emit({ type: "status", status: "idle" });
	assert.equal(sessions.orderWake(home.session.id, ORDER_PLAN_READY, ORDER_PLAN_NOTICE, "due"), true);
	assert.equal(last(home.session.id).sent.at(-1), ORDER_PLAN_READY);
});

// ── Connection changes from the chat (ADR-0046) ──

const ROWS = [{ what: "Turn on github", where: "app", note: "Runs gh" }];
const PROPOSAL = { changes: [{ action: "turn_on" as const, name: "github", where: "this_project" as const }], rows: ROWS, seen: "digest" };

test("rule 1: a connection change comes only from the turn of a user's message to a conversation, and one message gives one card", async (t) => {
	const { dir, sessions, last, events } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	const turn = "Lokkit takes a change to the connections only in the turn of the user's message.";
	last(id).emit({ type: "status", status: "working" });
	assert.equal(sessions.connectionMessage(id), "This conversation has no message from the user yet, so there's no change to propose.");
	last(id).emit({ type: "status", status: "idle" });
	sessions.send(1, id, "Turn on github");
	assert.equal(sessions.connectionMessage(id), turn, "sent, but its turn hasn't started");
	last(id).emit({ type: "status", status: "working" });
	assert.deepEqual(sessions.connectionMessage(id), { userTurns: 1, text: "Turn on github", given: false });
	// An order from the same message leaves the card free, and the other way round.
	sessions.markOrder(id);
	assert.deepEqual(sessions.connectionMessage(id), { userTurns: 1, text: "Turn on github", given: false });
	assert.ok(sessions.postConnections(id, PROPOSAL));
	assert.deepEqual(sessions.connectionMessage(id), { userTurns: 1, text: "Turn on github", given: true });
	const cards = () => (events.get(id) ?? []).filter((e) => e.type === "connections");
	assert.equal(cards().length, 1);
	assert.deepEqual({ ...cards()[0], id: "" }, { type: "connections", id: "", changes: ROWS }, "the page gets the rows, never what is stored");
	last(id).emit({ type: "status", status: "idle" });
	// The mark goes with a switch of agent.
	assert.ok((await sessions.switchSession(1, id, { cli: "codex" })).ok);
	last(id).emit({ type: "status", status: "working" });
	assert.equal((sessions.connectionMessage(id) as { given: boolean }).given, true);
	last(id).emit({ type: "status", status: "idle" });
	// A turn Lokkit started never counts, though the user's last message named it.
	assert.deepEqual(sessions.whatNow(1, id), { ok: true, asked: true });
	last(id).emit({ type: "status", status: "working" });
	assert.equal(sessions.connectionMessage(id), "Lokkit started this turn, so it takes no change to the connections. Wait for the user's next message.");
	last(id).emit({ type: "status", status: "idle" });
	sessions.send(1, id, "And Gmail");
	last(id).emit({ type: "status", status: "working" });
	assert.deepEqual(sessions.connectionMessage(id), { userTurns: 2, text: "And Gmail", given: false });
	// A planner and a Build never propose one.
	const only = "Only a conversation can propose a change to the connections.";
	const plan = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
	assert.ok(plan.ok);
	sessions.send(1, plan.session.id, "Turn on github");
	last(plan.session.id).emit({ type: "status", status: "working" });
	assert.equal(sessions.connectionMessage(plan.session.id), only);
	const build = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
	last(build.thread).emit({ type: "status", status: "working" });
	assert.equal(sessions.connectionMessage(build.thread), only);
	await sessions.close(1, id);
	assert.equal(sessions.connectionMessage(id), only, "a closed conversation isn't held");
	assert.equal(sessions.postConnections(id, PROPOSAL), false);
});

test("D3: a refused change shows one line, not one for each try", async (t) => {
	const { sessions, last, events } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	const lines = () => (events.get(id) ?? []).flatMap((e) => e.type === "connectionsRefused" ? [`${e.action} ${e.name}`] : []);
	sessions.send(1, id, "Read my email");
	last(id).emit({ type: "status", status: "working" });
	sessions.postConnectionRefused(id, "add", "weather");
	sessions.postConnectionRefused(id, "add", "weather");
	assert.deepEqual(lines(), ["add weather"]);
	last(id).emit({ type: "status", status: "idle" });
	sessions.send(1, id, "yes, do it");
	last(id).emit({ type: "status", status: "working" });
	sessions.postConnectionRefused(id, "add", "weather");
	assert.deepEqual(lines(), ["add weather", "add weather"], "a new message's refusal shows");
});

/** A conversation whose message gave a card, with its agent still in that turn. */
async function carded(t: { after(fn: () => unknown): void }, more: Parameters<typeof setup>[2] = {}) {
	const s = setup(t, {}, more);
	const home = await s.sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	s.sessions.send(1, id, "Turn on github");
	s.last(id).emit({ type: "status", status: "working" });
	assert.ok(s.sessions.postConnections(id, PROPOSAL));
	const chat = () => (s.events.get(id) ?? []).filter((e) => e.type === "connections" || e.type === "connectionsEnded");
	const card = chat()[0]!.id;
	return { ...s, id, chat, card, ends: () => chat().flatMap((e) => (e.type === "connectionsEnded" ? [e.state] : [])) };
}

const SPLIT: SplitProposal = { title: "trip planner", branch: "trip-planner", base: "main", build: true, merge: true, said: "Do it", pieces: [{ title: "Trips", line: "Save a trip", after: [] }, { title: "Map", line: "Show it", after: [1] }] };

/** A conversation whose message proposed a split, with its agent still in that turn. */
async function proposedSplit(t: { after(fn: () => unknown): void }) {
	const s = setup(t);
	const home = await s.sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	s.sessions.send(1, id, "Do it");
	s.last(id).emit({ type: "status", status: "working" });
	assert.ok(s.sessions.postSplit(id, SPLIT));
	const chat = () => (s.events.get(id) ?? []).filter((e) => e.type === "split" || e.type === "splitEnded");
	return { ...s, id, chat, card: chat()[0]!.id, ends: () => chat().flatMap((e) => (e.type === "splitEnded" ? [e.state] : [])) };
}

test("a split card: held by its session, given to one click of its own window, and ended once", async (t) => {
	const { sessions, id, card, chat, ends, last } = await proposedSplit(t);
	const { said: _, ...shown } = SPLIT;
	assert.deepEqual(chat(), [{ type: "split", id: card, ...shown }], "the message's words stay with Lokkit");
	assert.equal(sessions.postSplit(id, { ...SPLIT, title: "a\u202Eb" }), false, "one that can't be shown as it is");
	assert.deepEqual(ends(), [], "leaves the open card alone");
	assert.equal(sessions.takeSplit(2, card), undefined, "another window's click");
	assert.equal(sessions.takeSplit(1, "split-other"), undefined);
	assert.deepEqual(sessions.takeSplit(1, card), { session: id, project: PROJECT, ...SPLIT });
	assert.equal(sessions.takeSplit(1, card), undefined, "a second click");
	// Refused: it takes a click again.
	sessions.releaseSplit(id, card);
	assert.ok(sessions.takeSplit(1, card));
	assert.equal(sessions.splitHeld(id, card), true);
	const sent = last(id).sent.length;
	sessions.approvedSplit(id, card);
	sessions.approvedSplit(id, card);
	sessions.releaseSplit(id, card);
	assert.deepEqual([ends(), sessions.splitHeld(id, card), sessions.takeSplit(1, card)], [["approved"], false, undefined]);
	last(id).emit({ type: "status", status: "idle" });
	assert.equal(last(id).sent.length, sent, "the pieces' cards and notice say it; the agent gets no turn for it");
});

test("an open split card ends as Not started: on a new message, a new card, a switch of agent, a close, an agent that ended and a quit; the click under way outlives a message only", async (t) => {
	const message = await proposedSplit(t);
	message.sessions.send(1, message.id, "Make the map first");
	assert.deepEqual([message.ends(), message.sessions.takeSplit(1, message.card)], [["notStarted"], undefined]);
	const types = message.events.get(message.id)!.map((e) => e.type);
	assert.ok(types.indexOf("splitEnded") < types.lastIndexOf("user"), "before the message");

	const again = await proposedSplit(t);
	assert.ok(again.sessions.postSplit(again.id, SPLIT));
	assert.deepEqual(again.chat().map((e) => e.type), ["split", "splitEnded", "split"]);
	assert.equal(again.sessions.takeSplit(1, again.card), undefined);
	assert.ok(again.sessions.takeSplit(1, again.chat().at(-1)!.id));

	const switched = await proposedSplit(t);
	switched.last(switched.id).emit({ type: "status", status: "idle" });
	assert.ok(switched.sessions.takeSplit(1, switched.card));
	assert.ok((await switched.sessions.switchSession(1, switched.id, { cli: "codex" })).ok);
	assert.deepEqual([switched.ends(), switched.sessions.splitHeld(switched.id, switched.card)], [["notStarted"], false], "though the click was being carried out: the save finds it gone");

	const closed = await proposedSplit(t);
	assert.ok(closed.sessions.takeSplit(1, closed.card));
	await closed.sessions.close(1, closed.id);
	assert.deepEqual([closed.ends(), closed.sessions.splitHeld(closed.id, closed.card)], [["notStarted"], false]);

	const ended = await proposedSplit(t);
	ended.last(ended.id).end();
	await until(() => ended.ends().length > 0);
	assert.deepEqual(ended.ends(), ["notStarted"]);

	const quit = await proposedSplit(t);
	await quit.sessions.closeAll();
	assert.deepEqual(quit.ends(), ["notStarted"]);

	// A message while the click is carried out: the feature starts, or the refused card ends as the message would have ended it.
	for (const works of [true, false]) {
		const under = await proposedSplit(t);
		assert.ok(under.sessions.takeSplit(1, under.card));
		under.sessions.send(1, under.id, "And hurry");
		assert.deepEqual([under.ends(), under.sessions.splitHeld(under.id, under.card)], [[], true]);
		under.sessions[works ? "approvedSplit" : "releaseSplit"](under.id, under.card);
		assert.deepEqual(under.ends(), [works ? "approved" : "notStarted"]);
	}
});

const SWITCH: HeldSwitch = { request: { to: "map-tiles", how: "here", from: "main" }, work: [{ kind: "build", title: "Launch 2.4", state: "", done: 4, total: 9 }], along: 3 };

/** A conversation whose message asked for a switch that needs a click, with its agent still in that turn. */
async function askedSwitch(t: { after(fn: () => unknown): void }) {
	const halted: string[] = [];
	const s = setup(t, {}, { halted });
	const home = await s.sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	s.sessions.send(1, id, "Switch to map-tiles");
	s.last(id).emit({ type: "status", status: "working" });
	const message = s.sessions.takeGit(id, "switch");
	assert.ok(typeof message !== "string");
	assert.ok(s.sessions.postSwitch(id, SWITCH, message));
	const chat = () => (s.events.get(id) ?? []).filter((e) => e.type === "switchAsk" || e.type === "switchEnded");
	return { ...s, id, halted, message, chat, card: chat()[0]!.id, ends: () => chat().flatMap((e) => (e.type === "switchEnded" ? [e.state] : [])) };
}

test("ADR-0055, invariant 10: a switch card is held by its session, given to one click of its own window, shows new rows in place, and ends once", async (t) => {
	const { sessions, id, card, chat, ends, last, message } = await askedSwitch(t);
	const shown = { type: "switchAsk", id: card, from: "main", to: "map-tiles", isNew: false, work: SWITCH.work, along: 3 };
	assert.deepEqual(chat(), [shown]);
	assert.equal(sessions.postSwitch(id, { ...SWITCH, work: [] }, message), false, "one that can't be shown");
	assert.deepEqual(ends(), [], "leaves the open card alone");
	assert.equal(sessions.takeSwitch(2, card), undefined, "another window's click");
	assert.equal(sessions.takeSwitch(1, "switch-other"), undefined);
	assert.deepEqual(sessions.takeSwitch(1, card), { ...SWITCH, said: "Switch to map-tiles", session: id, project: PROJECT });
	assert.equal(sessions.takeSwitch(1, card), undefined, "a second click");
	assert.equal(sessions.postSwitch(id, SWITCH, message), false, "nor another card meanwhile");
	const work: HeldSwitch["work"] = [...SWITCH.work, { kind: "planner", title: "Share\nlinks\u202E" }];
	sessions.releaseSwitch(id, card, { work, along: 0 });
	assert.deepEqual(chat(), [shown, { ...shown, work: [...SWITCH.work, { kind: "planner", title: "Share links[U+202E]" }], along: 0 }], "an agent's title can hide nothing");
	assert.deepEqual(sessions.takeSwitch(1, card)?.work, work);
	sessions.releaseSwitch(id, card);
	assert.ok(sessions.takeSwitch(1, card));
	const sent = last(id).sent.length;
	sessions.endSwitch(id, card, "switched");
	sessions.endSwitch(id, card, "notSwitched");
	sessions.releaseSwitch(id, card);
	assert.deepEqual([ends(), sessions.takeSwitch(1, card)], [["switched"], undefined]);
	last(id).emit({ type: "status", status: "idle" });
	assert.equal(last(id).sent.length, sent, "no turn starts for it");
});

test("ADR-0055: an open switch card ends as Not switched on a new message, a new card, a switch of agent, a close, an agent that ended and a quit", async (t) => {
	const message = await askedSwitch(t);
	message.sessions.send(1, message.id, "No, stay");
	assert.deepEqual([message.ends(), message.sessions.takeSwitch(1, message.card)], [["notSwitched"], undefined]);
	const types = message.events.get(message.id)!.map((e) => e.type);
	assert.ok(types.indexOf("switchEnded") < types.lastIndexOf("user"), "before the message");
	assert.equal(message.sessions.postSwitch(message.id, SWITCH, message.message), false, "a late answer to the message before shows no card");

	const again = await askedSwitch(t);
	assert.ok(again.sessions.postSwitch(again.id, SWITCH, again.message));
	assert.deepEqual(again.chat().map((e) => e.type), ["switchAsk", "switchEnded", "switchAsk"]);
	assert.equal(again.sessions.takeSwitch(1, again.card), undefined);
	assert.ok(again.sessions.takeSwitch(1, again.chat().at(-1)!.id));
	again.sessions.releaseSwitch(again.id, again.chat().at(-1)!.id);

	const switched = await askedSwitch(t);
	switched.last(switched.id).emit({ type: "status", status: "idle" });
	assert.ok((await switched.sessions.switchSession(1, switched.id, { cli: "codex" })).ok);
	const closed = await askedSwitch(t);
	await closed.sessions.close(1, closed.id);
	const ended = await askedSwitch(t);
	ended.last(ended.id).end();
	await until(() => ended.ends().length > 0);
	const quit = await askedSwitch(t);
	await quit.sessions.closeAll();
	for (const s of [switched, closed, ended, quit]) assert.deepEqual([s.ends(), s.sessions.takeSwitch(1, s.card)], [["notSwitched"], undefined]);
});

test("ADR-0055: a click that is being carried out is finished before a message, a switch of agent, a close or a quit ends the card", async (t) => {
	for (const done of [true, false]) {
		const finish = (s: Awaited<ReturnType<typeof askedSwitch>>) => done ? s.sessions.endSwitch(s.id, s.card, "switched") : s.sessions.releaseSwitch(s.id, s.card);
		const message = await askedSwitch(t);
		assert.ok(message.sessions.takeSwitch(1, message.card));
		message.sessions.send(1, message.id, "And hurry");
		assert.deepEqual(message.ends(), []);
		finish(message);
		assert.deepEqual(message.ends(), [done ? "switched" : "notSwitched"]);
		for (const end of ["agent", "close", "quit"] as const) {
			const s = await askedSwitch(t);
			s.last(s.id).emit({ type: "status", status: "idle" });
			assert.ok(s.sessions.takeSwitch(1, s.card));
			let over = false;
			const ending = (end === "agent" ? s.sessions.switchSession(1, s.id, { cli: "codex" }) : end === "close" ? s.sessions.close(1, s.id) : s.sessions.closeAll()).then(() => { over = true; });
			await until(() => s.halted.includes("card"));
			assert.deepEqual([over, s.ends()], [false, []], end);
			finish(s);
			await ending;
			assert.deepEqual(s.ends(), [done ? "switched" : "notSwitched"], end);
		}
	}
});

test("rule 10: a card gives its change to one click of its own window, and its end is told once the conversation is idle, in a turn that gives nothing", async (t) => {
	const { sessions, last, id, card, ends, events } = await carded(t);
	assert.equal(sessions.takeConnections(2, card), undefined, "another window's click");
	assert.equal(sessions.takeConnections(1, "connections-other"), undefined);
	assert.deepEqual(sessions.takeConnections(1, card), { session: id, project: PROJECT, ...PROPOSAL });
	assert.equal(sessions.takeConnections(1, card), undefined, "a second click");
	// A save that failed gives the click back.
	sessions.releaseConnections(id, card);
	assert.ok(sessions.takeConnections(1, card));
	sessions.endConnections(id, card, "approved", ["API_KEY"]);
	sessions.endConnections(id, card, "notChanged");
	assert.deepEqual(ends(), ["approved"], "one end");
	assert.equal(sessions.connectionsHeld(id, card), false);
	const sent = last(id).sent.length;
	assert.equal(last(id).sent.includes(CONNECTIONS_APPROVED), false, "not during its turn");
	last(id).emit({ type: "status", status: "idle" });
	assert.deepEqual(last(id).sent.slice(sent), [CONNECTIONS_APPROVED]);
	assert.ok(!(events.get(id) ?? []).some((e) => (e.type === "user" || e.type === "notice") && e.text.includes("connections")), "the card already says it");
	last(id).emit({ type: "status", status: "working" });
	assert.match(sessions.connectionMessage(id) as string, /^Lokkit started this turn/);
	assert.match(sessions.orderMessage(id) as string, /^Lokkit started this turn/);
	last(id).emit({ type: "status", status: "idle" });
	assert.equal(last(id).sent.length, sent + 1, "told once");
});

test("an open card ends as Not changed: on a new message, a switch of agent, a close, and an agent that ended; one being saved keeps its yes through a message only", async (t) => {
	const message = await carded(t);
	message.sessions.send(1, message.id, "Never mind");
	assert.deepEqual(message.ends(), ["notChanged"]);
	assert.equal(message.sessions.takeConnections(1, message.card), undefined);
	const types = (message.events.get(message.id) ?? []).map((e) => e.type);
	assert.ok(types.indexOf("connectionsEnded") < types.lastIndexOf("user"), "before the message");

	const switched = await carded(t);
	switched.last(switched.id).emit({ type: "status", status: "idle" });
	assert.ok(switched.sessions.takeConnections(1, switched.card));
	assert.ok((await switched.sessions.switchSession(1, switched.id, { cli: "codex" })).ok);
	assert.deepEqual([switched.ends(), switched.sessions.connectionsHeld(switched.id, switched.card)], [["notChanged"], false], "though it was being saved: the save finds it gone");

	const closed = await carded(t);
	assert.ok(closed.sessions.takeConnections(1, closed.card));
	await closed.sessions.close(1, closed.id);
	assert.deepEqual([closed.ends(), closed.sessions.connectionsHeld(closed.id, closed.card)], [["notChanged"], false]);

	const ended = await carded(t);
	ended.last(ended.id).end();
	await until(() => ended.ends().length > 0);
	assert.deepEqual(ended.ends(), ["notChanged"]);

	const saving = await carded(t);
	assert.ok(saving.sessions.takeConnections(1, saving.card));
	saving.sessions.send(1, saving.id, "And hurry");
	assert.deepEqual([saving.ends(), saving.sessions.connectionsHeld(saving.id, saving.card)], [[], true]);
	saving.sessions.endConnections(saving.id, saving.card, "stale");
	assert.deepEqual(saving.ends(), ["stale"]);
	saving.last(saving.id).emit({ type: "status", status: "idle" });
	assert.equal(saving.last(saving.id).sent.at(-1), CONNECTIONS_UNCHANGED);
});

test("the agent is told only after it has started again with what was turned on", async (t) => {
	const on: string[] = [];
	const { sessions, launches, id, card } = await carded(t, { mcpAllowlist: on });
	launches.at(-1)!.emit({ type: "status", status: "idle" });
	sessions.takeConnections(1, card);
	on.push("github");
	sessions.endConnections(id, card, "approved");
	assert.equal(launches.at(-1)!.sent.includes(CONNECTIONS_APPROVED), false);
	await until(() => launches.at(-1)!.sent.includes(CONNECTIONS_APPROVED));
	assert.equal(launches.length, 2, "a new process, with the server");
	assert.equal(launches[0]!.sent.includes(CONNECTIONS_APPROVED), false);
});

// ── A server that needs the user's sign-in (settings README §9) ──

/** The sign-in lines a conversation showed, as "<name> <state>", each with its row. */
const signInLines = (events: Map<string, ChatEvent[]>, id: string) => (events.get(id) ?? []).flatMap((e) => (e.type === "signIn" ? [{ row: e.id, said: `${e.name} ${e.state}` }] : []));
const said = (events: Map<string, ChatEvent[]>, id: string) => signInLines(events, id).map((l) => l.said);
/** A server the session can be given: found in the user's own settings needs a CLI, one added in Lokkit doesn't. */
const NOTES: AddedServer[] = [{ name: "notes", url: "https://notes.example/mcp" }, { name: "maps", url: "https://maps.example/mcp" }];

test("a server that needs a sign-in gets one line per launch, after the user's first message, and nothing else: no failure and no need of the user", async (t) => {
	const heard: string[] = [];
	const on = ["notes", "maps"];
	const { sessions, last, events, dir, launches } = setup(t, {}, { addedServers: [...NOTES, { name: "tides", url: "https://tides.example/mcp" }], mcpAllowlist: on, heard });
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	last(id).server("notes", "signIn");
	last(id).server("other", "signIn");
	assert.deepEqual(said(events, id), [], "nothing is saved or shown for a conversation with no message");
	assert.equal(new Store(join(dir, "store")).readConversation(PROJECT, id).length, 0);
	sessions.send(1, id, "What's the tide?");
	assert.deepEqual(said(events, id), ["notes needed"], "only one of the servers that are on");
	const types = events.get(id)!.map((e) => e.type);
	assert.ok(types.indexOf("signIn") > types.indexOf("user"));
	last(id).server("notes", "signIn");
	last(id).server("maps", "ready");
	assert.deepEqual(said(events, id), ["notes needed"], "each turn's check says it again, the chat doesn't");
	assert.deepEqual(heard, ["claude notes true", "claude notes true", "claude maps false"]);
	assert.deepEqual([...sessions.serverTrouble(PROJECT)], [], "it isn't one that didn't start");
	assert.equal(events.get(id)!.some((e) => e.type === "status" && e.status === "waiting"), false);
	// It ran out while the agent worked: also one line.
	last(id).server("maps", "signIn");
	assert.deepEqual(said(events, id), ["notes needed", "maps needed"]);
	assert.deepEqual(new Store(join(dir, "store")).readConversation(PROJECT, id).filter((e) => e.type === "signIn").length, 2);
	// The next launch says it once more.
	on.push("tides");
	last(id).emit({ type: "status", status: "idle" });
	sessions.send(1, id, "Again");
	await until(() => launches.length === 2 && last(id).sent.includes("Again"));
	last(id).server("notes", "signIn");
	last(id).server("notes", "signIn");
	assert.deepEqual(said(events, id), ["notes needed", "maps needed", "notes needed"]);
});

test("signed in later: every line about that server and agent says so in place, and the next message starts the agent again with it", async (t) => {
	let times = 0;
	const heard: string[] = [];
	const { sessions, launches, last, events } = setup(t, {}, { addedServers: NOTES, mcpAllowlist: ["notes", "maps"], signInTimes: (name, cli) => (name === "notes" && cli === "claude" ? times : 0), heard });
	const start = async (cli: Cli) => {
		const home = await sessions.start(1, PROJECT, { cli });
		assert.ok(home.ok);
		sessions.send(1, home.session.id, "Hello");
		last(home.session.id).server("notes", "signIn");
		return home.session.id;
	};
	const [a, b, codex] = [await start("claude"), await start("claude"), await start("codex")];
	last(a).server("maps", "signIn");
	const unsent = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(unsent.ok);
	last(unsent.session.id).server("notes", "signIn");
	times = 1;
	sessions.signedIn("notes", "claude");
	assert.deepEqual([said(events, a), said(events, b), said(events, codex)], [["notes needed", "maps needed", "notes signedIn"], ["notes needed", "notes signedIn"], ["notes needed"]]);
	const lines = signInLines(events, b);
	assert.equal(lines[0]!.row, lines[1]!.row, "the same row");
	sessions.send(1, unsent.session.id, "Hello");
	assert.deepEqual(said(events, unsent.session.id), [], "a line that still waited isn't shown");
	sessions.signedIn("notes", "claude");
	assert.equal(said(events, b).length, 2, "told once");
	// The agent that runs was started without the sign-in: what it says now is out of date.
	heard.length = 0;
	last(b).server("notes", "signIn");
	assert.deepEqual([heard, said(events, b).length], [[], 2]);
	const before = launches.length;
	last(b).emit({ type: "status", status: "idle" });
	sessions.send(1, b, "And now?");
	await until(() => launches.length > before);
	await until(() => last(b).sent.includes("And now?"));
	// It ran out later.
	last(b).server("notes", "signIn");
	assert.deepEqual(said(events, b), ["notes needed", "notes signedIn", "notes needed"]);
});

test("planners and Builds get the line too", async (t) => {
	const { dir, sessions, last, events } = setup(t, {}, { addedServers: NOTES, mcpAllowlist: ["notes"] });
	const plan = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
	assert.ok(plan.ok);
	last(plan.session.id).server("notes", "signIn");
	const build = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
	last(build.thread).server("notes", "signIn");
	assert.deepEqual([said(events, plan.session.id), said(events, build.thread)], [["notes needed"], ["notes needed"]]);
});

test("an approved card asks for the sign-ins its servers need, once each: its end shows at once, the agent hears of it after the check, and signing in takes it off", async (t) => {
	const on: string[] = [];
	const checked: string[] = [];
	const answer = Promise.withResolvers<void>();
	const { sessions, last, events, id, card } = await carded(t, {
		addedServers: NOTES, mcpAllowlist: on,
		signInStatus: async (name, cli) => {
			checked.push(`${cli} ${name}`);
			await answer.promise;
			return name === "notes" ? { ok: true, state: "needed" } : { ok: false, error: "no" };
		},
	});
	const ends = () => (events.get(id) ?? []).flatMap((e) => (e.type === "connectionsEnded" ? [{ state: e.state, needs: e.needs, signIn: e.signIn }] : []));
	last(id).emit({ type: "status", status: "idle" });
	sessions.takeConnections(1, card);
	on.push("notes", "maps");
	sessions.endConnections(id, card, "approved", [], ["notes", "maps"]);
	const plain = { state: "approved", needs: undefined, signIn: undefined };
	assert.deepEqual([ends(), checked], [[plain], ["claude notes", "claude maps"]]);
	assert.equal(last(id).sent.some((text) => text.startsWith("Lokkit:")), false, "not before Lokkit knows");
	answer.resolve();
	await until(() => last(id).sent.includes(CONNECTIONS_SIGN_IN));
	assert.deepEqual(ends(), [plain, { ...plain, signIn: ["notes"] }]);
	assert.equal(last(id).sent.includes(CONNECTIONS_APPROVED), false);
	last(id).server("notes", "signIn");
	last(id).server("maps", "signIn");
	assert.deepEqual(said(events, id), ["maps needed"], "the card stands for notes; maps couldn't be checked, so it gets the line");
	sessions.signedIn("notes", "codex");
	assert.equal(ends().length, 2);
	sessions.signedIn("notes", "claude");
	assert.deepEqual(ends().at(-1), plain);
});

test("a card whose servers need no sign-in says only that it was approved", async (t) => {
	const { sessions, last, events, id, card } = await carded(t, { signInStatus: async () => ({ ok: true, state: "none" }) });
	last(id).emit({ type: "status", status: "idle" });
	sessions.takeConnections(1, card);
	sessions.endConnections(id, card, "approved", [], ["github"]);
	await until(() => last(id).sent.includes(CONNECTIONS_APPROVED));
	assert.equal(events.get(id)!.filter((e) => e.type === "connectionsEnded").length, 1);
});

// ── Lokkit tells a conversation what changed in its work (ADR-0047) ──

const TOLD = "“Quiet hours” finished. Lokkit told this conversation.";
const CHANGED = [{ plan: "p-0123456789ab", key: "a".repeat(40) }];
const told = () => ({ changed: CHANGED, notice: TOLD });
const never = () => assert.fail("nothing may be recorded");
/** The turn's end, as the real drivers report it: the signal, then idle. */
const ends = (launch: Launch) => {
	launch.turnEnd();
	launch.emit({ type: "status", status: "idle" });
};

test("told: a work wake goes only to a live, idle conversation with nothing queued, records before it sends, and shows one logged notice and no user row", async (t) => {
	for (const cli of ["claude", "codex"] as const) {
		const { sessions, last, events, store, threads } = setup(t);
		const home = await sessions.start(1, PROJECT, { cli });
		assert.ok(home.ok);
		const { id } = home.session;
		assert.equal(sessions.workWake(id, ["k"], never), false, "no message yet");
		sessions.send(1, id, "build it");
		const launch = last(id);
		for (const status of ["working", "waiting"] as const) {
			launch.emit({ type: "status", status });
			assert.equal(sessions.workWake(id, ["k"], never), false, status);
		}
		ends(launch);
		const queued = sessions.sendParts(1, id, [{ type: "text", text: "held" }]);
		assert.equal(sessions.workWake(id, ["k"], never), false, "something queued");
		await queued;
		launch.emit({ type: "status", status: "working" });
		ends(launch);
		assert.equal(sessions.workWake(id, [], never), false, "nothing to tell");
		assert.equal(sessions.workWake(id, ["k"], () => undefined), false, "what there was no longer stands");
		assert.equal(sessions.byToken(launch.token)!.changed, undefined);
		const before = events.get(id)!.length;
		const title = threads.at(-1)!.thread.title;
		const steps: string[] = [];
		assert.equal(sessions.workWake(id, ["k"], () => {
			steps.push(`recorded with ${launch.sent.length} sent`);
			// A change that comes from the record itself can't start a second one.
			assert.equal(sessions.workWake(id, ["other"], never), false);
			assert.equal(sessions.orderWake(id, "WAKE", "n", "due"), false);
			return told();
		}), true, cli);
		assert.deepEqual([steps, launch.sent.slice(2)], [["recorded with 2 sent"], [WORK_CHANGED]]);
		assert.deepEqual(events.get(id)!.slice(before).map((e) => [e.type, (e as { text?: string }).text, (e as { level?: string }).level, "plan" in e]), [["notice", TOLD, "info", false]]);
		const logged = store.readConversation(PROJECT, id);
		assert.equal(logged.filter((e) => e.type === "notice" && e.text === TOLD).length, 1);
		assert.equal(logged.filter((e) => e.type === "user").length, 2);
		assert.equal(threads.at(-1)!.thread.title, title);
		assert.deepEqual(sessions.byToken(launch.token)!.changed, CHANGED);
		const plan = await sessions.resume(1, PROJECT, savedThread({ cli, mode: "plan", ...(cli === "claude" ? { claudeSessionId: randomUUID() } : { codexThreadId: randomUUID() }) }), "go");
		assert.ok(plan.ok);
		ends(last(plan.session.id));
		assert.equal(sessions.workWake(plan.session.id, ["k"], never), false, "a planner");
		await sessions.close(1, id);
		assert.equal(sessions.workWake(id, ["k"], never), false, "closed");
	}
});

test("told: the summary turn never takes the checkout or a place in its queue, even with the user's next message waiting; that message's own turn has its ordinary rights", async (t) => {
	for (const cli of ["claude", "codex"] as const) {
		const { sessions, last, events } = setup(t);
		const home = await sessions.start(1, PROJECT, { cli, message: "build it" });
		assert.ok(home.ok);
		const { id } = home.session;
		const launch = last(id);
		launch.emit({ type: "status", status: "working" });
		ends(launch);
		assert.equal(sessions.workWake(id, ["k"], told), true);
		launch.emit({ type: "status", status: "working" });
		const refused = () => {
			assert.deepEqual(sessions.claim(id), { ok: false, error: WORK_TURN }, cli);
			assert.deepEqual(sessions.checkout(PROJECT), { waiting: [], merges: [] });
			assert.deepEqual(sessions.byToken(launch.token)!.changed, CHANGED);
		};
		refused();
		launch.emit({ type: "status", status: "waiting" });
		refused();
		// Lokkit's own action has the checkout at once, while the reply is still being written.
		launch.emit({ type: "status", status: "working" });
		const release = await sessions.waitForCheckout(PROJECT, { build: "b-0123456789ab" }, 1);
		assert.ok(release);
		assert.deepEqual(sessions.checkout(PROJECT).holder, { lokkit: "merge" });
		assert.deepEqual(sessions.claim(id), { ok: false, error: WORK_TURN });
		assert.deepEqual(sessions.checkout(PROJECT).waiting, []);
		release();
		refused();
		// The user's next message waits behind this turn: it doesn't make this turn theirs.
		sessions.send(1, id, "now rename the button");
		refused();
		// It starts with no idle between: the drivers signal the end first.
		launch.turnEnd();
		assert.equal(sessions.byToken(launch.token)!.changed, undefined);
		assert.equal((sessions.orderMessage(id) as { said: string }).said, "now rename the button");
		assert.equal(sessions.claim(id).ok, true);
		assert.equal(sessions.holds(id), true);
		assert.equal(events.get(id)!.filter((e) => e.type === "user").length, 2);
		ends(launch);
	}
});

test("told: a conversation told that the checkout is free may still claim it, and hears of its work only after", async (t) => {
	const { sessions, last } = setup(t);
	const one = await sessions.start(1, PROJECT, { cli: "claude", message: "edit" });
	const two = await sessions.start(1, PROJECT, { cli: "codex", message: "edit too" });
	assert.ok(one.ok && two.ok);
	for (const { session } of [one, two]) last(session.id).emit({ type: "status", status: "working" });
	assert.equal(sessions.claim(one.session.id).ok, true);
	assert.equal(sessions.claim(two.session.id).ok, false);
	ends(last(two.session.id));
	// It is told of its work while it waits, and keeps its place.
	assert.equal(sessions.workWake(two.session.id, ["k"], told), true);
	last(two.session.id).emit({ type: "status", status: "working" });
	ends(last(one.session.id));
	assert.deepEqual(sessions.checkout(PROJECT).waiting, [two.session.id]);
	ends(last(two.session.id));
	assert.deepEqual(last(two.session.id).sent.slice(1), [WORK_CHANGED, CHECKOUT_FREE]);
	last(two.session.id).emit({ type: "status", status: "working" });
	assert.equal(sessions.workWake(two.session.id, ["k2"], never), false);
	assert.equal(sessions.claim(two.session.id).ok, true);
	ends(last(two.session.id));
});

test("told: the mark ends with its turn: at a Stop, an exit, a close and a switch, and an old agent's end never touches the new one's", async (t) => {
	const { sessions, last, launches } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude", message: "build it" });
	assert.ok(home.ok);
	const { id } = home.session;
	const marked = () => sessions.byToken(last(id).token)?.changed !== undefined;
	const summarize = () => {
		assert.equal(sessions.workWake(id, ["k"], told), true);
		last(id).emit({ type: "status", status: "working" });
		assert.equal(marked(), true);
	};
	last(id).emit({ type: "status", status: "working" });
	ends(last(id));
	summarize();
	assert.equal(sessions.stop(1, id), true);
	assert.equal(marked(), true, "until the agent says it stopped");
	ends(last(id));
	assert.equal(marked(), false);
	// Switched to the other agent: a late end from the first one says nothing about this turn.
	const old = last(id);
	assert.ok((await sessions.switchSession(1, id, { cli: "codex" })).ok);
	assert.equal(marked(), false);
	sessions.send(1, id, "go on");
	last(id).emit({ type: "status", status: "working" });
	ends(last(id));
	summarize();
	old.turnEnd();
	assert.equal(marked(), true);
	// Closed and opened again in the middle of it.
	const count = launches.length;
	await sessions.close(1, id);
	const again = await sessions.resume(1, PROJECT, savedThread({ id, cli: "claude", mode: "home", claudeSessionId: randomUUID() }));
	assert.ok(again.ok);
	assert.deepEqual([launches.length, marked(), sessions.workWake(id, ["k"], () => undefined)], [count + 1, false, false]);
	// Its process ends by itself in the middle of it.
	summarize();
	last(id).end();
	await until(() => !sessions.live(id), "still running");
	assert.equal(sessions.workWake(id, ["k"], never), false);
});

test("told: a receipt that can't be saved sends nothing, says so once, and isn't tried again for the same work until the user writes; other work is", async (t) => {
	const { sessions, last, events } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude", message: "build it" });
	assert.ok(home.ok);
	const { id } = home.session;
	last(id).emit({ type: "status", status: "working" });
	ends(last(id));
	const fails = () => {
		throw new Error("Lokkit couldn't save this project (ENOSPC).");
	};
	assert.equal(sessions.workWake(id, ["k"], fails), false);
	assert.equal(sessions.workWake(id, ["k"], never), false, "not again and again");
	const said = () => events.get(id)!.filter((e) => e.type === "notice").map((e) => (e as { text: string }).text);
	assert.deepEqual(said(), ["Lokkit couldn't tell the conversation what changed in its work. Ask it what's open. Lokkit couldn't save this project (ENOSPC)."]);
	assert.deepEqual([last(id).sent.length, sessions.byToken(last(id).token)!.changed], [1, undefined]);
	assert.equal(sessions.orderWake(id, "WAKE", "n", "due"), true, "an order's wake doesn't depend on it");
	last(id).emit({ type: "status", status: "working" });
	ends(last(id));
	assert.equal(sessions.workWake(id, ["k", "new"], told), true, "new work");
	last(id).emit({ type: "status", status: "working" });
	ends(last(id));
	assert.equal(sessions.workWake(id, ["k"], never), false);
	sessions.send(1, id, "go on");
	last(id).emit({ type: "status", status: "working" });
	ends(last(id));
	assert.equal(sessions.workWake(id, ["k"], told), true);
	assert.deepEqual(said().slice(1), ["n", TOLD, TOLD]);
});

test("told: servers changed since the launch: nothing is recorded before the agent is ready again, then the work is looked at again, and a failed start is tried once for each order or work", async (t) => {
	t.mock.method(console, "error", () => {});
	for (const cli of ["claude", "codex"] as const) {
		let fail = false;
		const { sessions, launches, last, list, frees, events } = serverSetup(t, { failStart: () => fail });
		const home = await sessions.start(1, PROJECT, { cli, message: "one" });
		assert.ok(home.ok);
		const { id } = home.session;
		list.push("weather");
		frees.length = 0;
		assert.equal(sessions.workWake(id, ["k"], never), false, cli);
		assert.equal(sessions.workWake(id, ["k"], never), false, "it is starting again");
		await until(() => frees.length === 1, "not free");
		assert.equal(sessions.workWake(id, ["k"], told), true);
		assert.deepEqual(launches.map((l) => l.sent), [["one"], [WORK_CHANGED]], "never to the old process");
		last(id).emit({ type: "status", status: "working" });
		ends(last(id));

		// It can't start again: said once for this work, and its idle comes so what arrived meanwhile has its own try.
		fail = true;
		list.length = 0;
		const failures = () => events.get(id)!.filter((e) => e.type === "notice" && e.text.startsWith("Lokkit couldn't tell")).length;
		const tries = async (wake: () => boolean, more: number) => {
			const [before, looked] = [failures(), frees.length];
			assert.equal(wake(), false);
			await pause(more ? 0 : 50);
			if (more) await until(() => frees.length > looked, "no second look");
			assert.equal(failures() - before, more);
		};
		await tries(() => sessions.workWake(id, ["k2"], never), 1);
		await tries(() => sessions.workWake(id, ["k2"], never), 0);
		await tries(() => sessions.workWake(id, ["k2", "k3"], never), 1);
		await tries(() => sessions.workWake(id, ["k3"], never), 0);
		await tries(() => sessions.orderWake(id, "WAKE", "n", "due"), 1);
		await tries(() => sessions.orderWake(id, "WAKE", "n", "due"), 0);
		// The user's message starts it, and everything has its try again.
		fail = false;
		assert.equal(await sessions.send(1, id, "two"), true);
		last(id).emit({ type: "status", status: "working" });
		ends(last(id));
		assert.equal(sessions.workWake(id, ["k2"], told), true);
		assert.deepEqual(last(id).sent, ["two", WORK_CHANGED]);
	}
});

test("told: a conversation says it is free once it is opened with its history in, and when what was queued or a command sent nothing; never while busy, for a planner, or before its first message", async (t) => {
	const { sessions, last, frees, history, store } = setup(t, {}, { skillsFolder: tmpdir() });
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	assert.deepEqual(frees, []);
	sessions.send(1, id, "hi");
	last(id).emit({ type: "status", status: "working" });
	assert.equal((await sessions.sendParts(1, id, [{ type: "text", text: "held" }])).ok, true);
	assert.deepEqual(frees, [], "busy");
	ends(last(id));
	assert.deepEqual(frees, [], "a turn's end is its idle");
	// A message that couldn't go: nothing was sent, and nothing else would say so.
	const refused = await sessions.sendParts(1, id, [{ type: "skill", id: "project:gone" } as unknown as MessagePart]);
	assert.equal(refused.ok, false);
	assert.deepEqual(frees, [PROJECT]);
	assert.equal((await sessions.runCommand(1, id, "claude:nothing", {})).ok, false);
	await sessions.close(1, id);
	frees.length = 0;
	// Opened again with no log: its history comes first, then Lokkit's message can.
	const thread = savedThread({ cli: "claude", mode: "home", claudeSessionId: randomUUID() });
	history.events = [{ type: "user", id: "earlier", text: "an earlier message" }];
	assert.ok((await sessions.resume(1, PROJECT, thread)).ok);
	assert.deepEqual(frees, [PROJECT]);
	assert.equal(sessions.workWake(thread.id, ["k"], told), true);
	assert.deepEqual(store.readConversation(PROJECT, thread.id).map((e) => (e as { text?: string }).text), ["an earlier message", TOLD]);
	assert.ok((await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }))).ok);
	assert.deepEqual(frees, [PROJECT]);
});

// ── The branch of the project folder (ADR-0053) ──

/** What the agent of this launch got as its last message, whole, but for a handoff. */
const got = (launch: Launch) => sentText(undefined, launch.sent.at(-1)!, launch.extras.at(-1));
const moved = (was: string, now: string) => `Lokkit: the project folder is now on ${now}. It was on ${was}. Read files again before you rely on them.`;

for (const cli of ["claude", "codex"] as const) test(`branch, ${cli}: one line in front of the next message, whatever that is; the row, the record and an order's words stay the user's`, async (t) => {
	const { dir, sessions, last, events, store, idles } = setup(t, {}, { saves: true });
	const started = await sessions.start(1, PROJECT, { cli, message: "First" });
	assert.ok(started.ok);
	const { id } = started.session;
	const saved = () => store.snapshot(PROJECT).threads.find((x) => x.id === id)!;
	const say = (text: string) => assert.equal(sessions.send(1, id, text), true);
	const agent = () => last(id);

	// No branch known: nothing said, nothing kept. Then the first one known is only kept.
	say("Two");
	assert.deepEqual([got(agent()), agent().extras.at(-1), "branch" in saved()], ["Two", undefined, false]);
	sessions.onBranch(PROJECT, "main");
	say("Three");
	assert.deepEqual([got(agent()), agent().extras.at(-1), saved().branch], ["Three", undefined, "main"]);

	// A switch alone sends nothing and starts nothing.
	const before = [agent().sent.length, events.get(id)!.length, idles.length];
	sessions.onBranch(PROJECT, "map-tiles");
	await pause(20);
	assert.deepEqual([agent().sent.length, events.get(id)!.length, idles.length], before);

	// The user's order: the agent gets the line in front; everything else is the user's own text.
	agent().emit({ type: "status", status: "working" });
	say("  Merge it\nplease");
	assert.equal(got(agent()), `${moved("main", "map-tiles")}\n\n  Merge it\nplease`);
	assert.deepEqual(sessions.orderMessage(id), { owner: 1, project: PROJECT, userTurns: 4, named: [], text: "  Merge it\nplease", said: "Merge it please" });
	for (const rows of [events.get(id)!, store.readConversation(PROJECT, id)]) {
		assert.equal(rows.filter((e) => e.type === "user").at(-1)!.text, "  Merge it\nplease");
		assert.ok(!JSON.stringify(rows).includes("the project folder is now"));
	}
	assert.equal(saved().branch, "map-tiles");
	agent().emit({ type: "status", status: "idle" });
	say("Again");
	assert.equal(got(agent()), "Again", "once");

	// Several are one, from the last message's branch to now; away and back is none.
	for (const branch of ["a", "b", null]) sessions.onBranch(PROJECT, branch);
	say("/compact");
	assert.equal(got(agent()), `${moved("map-tiles", "no branch")}\n\n/compact`);
	assert.equal(saved().branch, null);
	sessions.onBranch(PROJECT, "main");
	sessions.onBranch(PROJECT, null);
	say("Back");
	assert.equal(got(agent()), "Back");

	// With an attachment, whose note stays behind the text, and with parts.
	sessions.onBranch(PROJECT, "main");
	const file = join(dir, "notes.txt");
	writeFileSync(file, "x");
	assert.equal(await sessions.send(1, id, "Look", [file]), true);
	assert.equal(got(agent()), `${moved("no branch", "main")}\n\nLook\n\nAttached by the user in Lokkit:\n- file: ${file}`);
	const row = events.get(id)!.filter((e) => e.type === "user").at(-1)!;
	assert.deepEqual([row.text, row.attachments], ["Look", [{ kind: "file", path: file }]]);
	sessions.onBranch(PROJECT, "fix/#12");
	assert.deepEqual(await sessions.sendParts(1, id, [{ type: "text", text: "Parts" }]), { ok: true });
	assert.equal(got(agent()), `${moved("main", "fix/#12")}\n\nParts`);

	// Lokkit's own fixed message: the line, then the message. No user row and no message counted.
	sessions.onBranch(PROJECT, "main");
	const turns = events.get(id)!.filter((e) => e.type === "user").length;
	assert.deepEqual(await sessions.whatNow(1, id), { ok: true, asked: true });
	assert.equal(got(agent()), `${moved("fix/#12", "main")}\n\n${HOME_WHAT_NOW}`);
	assert.equal(events.get(id)!.filter((e) => e.type === "user").length, turns);
	assert.equal(saved().branch, "fix/#12", "saved at that turn's end");
	agent().emit({ type: "status", status: "working" });
	agent().emit({ type: "status", status: "idle" });
	assert.equal(saved().branch, "main");
});

test("branch: a skill's prompt keeps its form behind the line", async (t) => {
	const world = skillsWorld(t);
	const { sessions, last, events } = setup(t, {}, { confirm: world.confirm, skillsFolder: world.root });
	const started = await sessions.start(1, PROJECT, { cli: "claude", message: "hi" });
	assert.ok(started.ok);
	const { id } = started.session;
	sessions.onBranch(PROJECT, "main");
	sessions.send(1, id, "Hello");
	sessions.onBranch(PROJECT, "map-tiles");
	assert.deepEqual(await sessions.sendParts(1, id, [{ type: "skill", id: world.ids.review }, { type: "text", text: " this" }]), { ok: true });
	assert.equal(got(last(id)), `${moved("main", "map-tiles")}\n\n[use the project skill review: read ${world.review} and follow it] this`);
	assert.equal((events.get(id)!.filter((e) => e.type === "user").at(-1) as { text: string }).text, "/review this");
});

test("branch: right after a switch, CHECKOUT_FREE wakes the conversation with the line in front", async (t) => {
	const { sessions, a, status, last } = await checkoutFixture(t, 1);
	sessions.onBranch(PROJECT, "main");
	sessions.send(1, a, "Edit it");
	const release = await sessions.waitForCheckout(PROJECT, { switch: true }, 1);
	assert.equal(sessions.claim(a).ok, false);
	status(a, "idle");
	sessions.onBranch(PROJECT, "map-tiles");
	const before = last(a).sent.length;
	release!();
	assert.deepEqual([last(a).sent.length, got(last(a))], [before + 1, `${moved("main", "map-tiles")}\n\n${CHECKOUT_FREE}`]);
});

test("branch: a close and resume, an agent switch, and a restart of Lokkit keep what the agent last heard", async (t) => {
	const { sessions, last, store } = setup(t, {}, { saves: true });
	const started = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(started.ok);
	const { id } = started.session;
	const saved = () => store.snapshot(PROJECT).threads.find((x) => x.id === id)!;
	sessions.onBranch(PROJECT, "main");
	sessions.send(1, id, "One");
	await sessions.close(1, id);
	assert.equal(saved().branch, "main");
	sessions.onBranch(PROJECT, "map-tiles");
	assert.ok((await sessions.resume(1, PROJECT, saved())).ok);
	assert.equal(saved().branch, "main", "a resume tells it nothing yet");
	assert.equal(last(id).sent.length, 0);
	sessions.send(1, id, "Two");
	assert.equal(got(last(id)), `${moved("main", "map-tiles")}\n\nTwo`);

	// The other agent: its first message is the record, then the line, then the text.
	last(id).emit({ type: "status", status: "idle" });
	sessions.onBranch(PROJECT, "main");
	assert.ok((await sessions.switchSession(1, id, { cli: "codex" })).ok);
	const { handoff } = last(id).input;
	assert.ok(handoff);
	sessions.send(1, id, "Three");
	assert.equal(sentText(handoff, "Three", last(id).extras.at(-1)), `${handoff}\n\n${moved("map-tiles", "main")}\n\nThree`);

	// Another Sessions over the same saved thread, as after a restart, before and after it learns the branch.
	last(id).emit({ type: "status", status: "idle" });
	await sessions.close(1, id);
	const again = setup(t);
	assert.ok((await again.sessions.resume(1, PROJECT, saved())).ok);
	again.sessions.send(1, id, "Four");
	assert.equal(got(again.last(id)), "Four", "nothing is known yet");
	again.sessions.onBranch(PROJECT, "map-tiles");
	again.sessions.send(1, id, "Five");
	assert.equal(got(again.last(id)), `${moved("main", "map-tiles")}\n\nFive`);
});

test("branch: a planner in the project hears it, also with a plan change; a Build and a planner in a feature's folder never do", async (t) => {
	const group = "g-000000000001";
	const own: { feature?: SessionFeature } = {};
	const { dir, sessions, last, threads } = setup(t, {}, { saves: true, feature: async () => own.feature });
	const home = await sessions.start(1, PROJECT, { cli: "claude", message: "Plan it" });
	assert.ok(home.ok);
	sessions.onBranch(PROJECT, "main");
	const plan = await sessions.planHandoff(1, home.session.id, {});
	assert.ok(plan.ok && plan.session);
	const planner = plan.session.id;
	assert.equal(last(planner).extras.at(-1), undefined, "its first message only keeps the branch");
	const thread = () => threads.filter((x) => x.thread.id === planner).at(-1)!.thread;
	assert.equal(thread().branch, "main");
	sessions.onBranch(PROJECT, "map-tiles");
	assert.ok((await sessions.openPlanner(1, PROJECT, thread())).ok);
	assert.equal(got(last(planner)), `${moved("main", "map-tiles")}\n\n${PLANNER_FIRST_MESSAGES.planChange}`);
	assert.equal(last(planner).extras.at(-1)!.fixed, true, "still Lokkit's own: it answers no open question");
	last(planner).emit({ type: "status", status: "working" });
	last(planner).emit({ type: "status", status: "idle" });
	await sessions.close(1, planner);
	sessions.onBranch(PROJECT, "main");
	assert.ok((await sessions.openPlanner(1, PROJECT, thread())).ok);
	assert.equal(got(last(planner)), `${moved("map-tiles", "main")}\n\n${PLANNER_FIRST_MESSAGES.planChange}`);

	const build = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
	const worktree = join(dir, "worktrees", projectKey(PROJECT), group);
	mkdirSync(worktree, { recursive: true });
	own.feature = { id: group, worktree };
	last(home.session.id).emit({ type: "status", status: "idle" });
	const piece = await sessions.startPiece(home.session.id, { choice: {}, block: "One piece", feature: own.feature }, () => {});
	assert.ok(piece.ok);
	for (const branch of ["a", "b"]) {
		sessions.onBranch(PROJECT, branch);
		for (const id of [build.thread, piece.session.id]) {
			assert.equal(sessions.send(1, id, `On ${branch}`), true);
			assert.equal(got(last(id)), `On ${branch}`);
			assert.equal("branch" in threads.filter((x) => x.thread.id === id).at(-1)!.thread, false);
		}
	}
});

// ── ADR-0055: git, when the user's message asks for it ──

const GIVEN = /^This message already gave a (push|switch)\. Each works once for one message/;

test("git, rule 1: each action once for one message, beside an order; a refusal gives it back; never twice at once", async (t) => {
	const { sessions, last } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session, launch = last(id);
	const NO_TURN = "Lokkit uses git only in the turn of the user's message.";
	assert.equal(sessions.takeGit(id, "push"), NO_TURN, "idle");
	launch.emit({ type: "status", status: "working" });
	assert.match(sessions.takeGit(id, "push") as string, /^This conversation has no message from the user yet/);
	launch.emit({ type: "status", status: "idle" });
	sessions.send(1, id, "Merge it,\npush main and switch to map-tiles");
	assert.equal(sessions.takeGit(id, "push"), NO_TURN, "sent, but its turn hasn't started");
	launch.emit({ type: "status", status: "working" });
	sessions.markOrder(id);
	const push = sessions.takeGit(id, "push");
	assert.ok(typeof push !== "string", String(push));
	const { giveBack, ...message } = push;
	assert.deepEqual(message, { owner: 1, project: PROJECT, userTurns: 1, said: "Merge it, push main and switch to map-tiles" });
	assert.match(sessions.takeGit(id, "push") as string, GIVEN, "with no await between: two calls at once can't both pass");
	assert.ok(typeof sessions.takeGit(id, "switch") !== "string", "another action of the same message");
	assert.match(sessions.orderMessage(id) as string, /^This message already gave an order/, "the order's mark is its own");
	// Refused: the message still gives it, once.
	giveBack();
	assert.ok(typeof sessions.takeGit(id, "push") !== "string");
	assert.match(sessions.takeGit(id, "push") as string, GIVEN);
	// A question card's answer is no message.
	launch.emit({ type: "status", status: "waiting" });
	sessions.answer(1, id, "q", { a: "yes, push again" });
	launch.emit({ type: "status", status: "working" });
	assert.match(sessions.takeGit(id, "push") as string, GIVEN);
	launch.emit({ type: "status", status: "idle" });
	// The other agent keeps what the message gave, and a late refusal still gives it back.
	assert.ok((await sessions.switchSession(1, id, { cli: "codex" })).ok);
	last(id).emit({ type: "status", status: "working" });
	assert.match(sessions.takeGit(id, "switch") as string, GIVEN);
	last(id).emit({ type: "status", status: "idle" });
	sessions.send(1, id, "push");
	last(id).emit({ type: "status", status: "working" });
	assert.ok(typeof sessions.takeGit(id, "push") !== "string", "the next message gives it anew");
	giveBack();
	assert.match(sessions.takeGit(id, "push") as string, GIVEN, "a refusal of the message before gives nothing back here");
});

test("git, rule 1: nothing from a turn Lokkit started, a planner, a Build, a closed conversation, or one nobody knows", async (t) => {
	const { dir, sessions, last } = setup(t);
	const home = await sessions.start(1, PROJECT, { cli: "claude" });
	assert.ok(home.ok);
	const { id } = home.session;
	sessions.send(1, id, "Merge it, then push");
	for (const status of ["working", "idle"] as const) last(id).emit({ type: "status", status });
	assert.ok(sessions.orderWake(id, "Lokkit: merge", "Merging", "k"));
	last(id).emit({ type: "status", status: "working" });
	assert.match(sessions.takeGit(id, "push") as string, /^Lokkit started this turn, so it gives nothing to do with git/);
	const ONLY = "Only a conversation can ask Lokkit to use git.";
	const plan = await sessions.resume(1, PROJECT, savedThread({ cli: "claude", mode: "plan", claudeSessionId: randomUUID() }));
	assert.ok(plan.ok);
	sessions.send(1, plan.session.id, "push");
	last(plan.session.id).emit({ type: "status", status: "working" });
	const build = target(dir);
	assert.ok((await sessions.startBuild(1, PROJECT, build, "start")).ok);
	last(build.thread).emit({ type: "status", status: "working" });
	await sessions.close(1, id);
	for (const [who, other] of [["a planner", plan.session.id], ["a Build", build.thread], ["a closed one", id], ["nobody", randomUUID()]] as const) {
		assert.equal(sessions.takeGit(other, "push"), ONLY, who);
		assert.equal(typeof sessions.holdFor(other, "pull"), "string", who);
	}
	assert.equal(sessions.checkout(PROJECT).holder, undefined);
});

test("git, rule 5: the hold comes at once when the checkout is free or the caller's own, and is Busy without a place in line otherwise", async (t) => {
	const { sessions, a, b, status, last, checkout, events, released } = await checkoutFixture(t);
	// Free.
	const free = sessions.holdFor(a, "switch");
	assert.ok(typeof free !== "string");
	assert.deepEqual(checkout().holder, { lokkit: "switch" });
	assert.equal(sessions.holdFor(b, "commit"), "Busy: Lokkit is switching the project folder to another branch.");
	free();
	assert.equal(checkout().holder, undefined);
	// Another's.
	assert.ok(sessions.claim(b).ok);
	const said = events.get(a)!.length;
	assert.equal(sessions.holdFor(a, "commit"), "Busy: Conversation 1 is editing.");
	await Promise.resolve();
	assert.deepEqual([checkout().waiting, events.get(a)!.length], [[], said], "no line, and no notice");
	status(b, "idle");
	assert.equal(last(a).sent.length, 1, "nobody is told that it's free");
	status(a, "working");
	// Its own: Lokkit's action is what everyone sees, then the claim again. A merge that came meanwhile waits for the turn's end.
	assert.ok(sessions.claim(a).ok);
	const merge = sessions.waitForCheckout(PROJECT, { build: "b-000000000001" }, 1);
	const own = sessions.holdFor(a, "pull");
	assert.ok(typeof own !== "string");
	assert.deepEqual(checkout(), { holder: { lokkit: "pull" }, waiting: [], merges: ["b-000000000001"] });
	assert.deepEqual(sessions.claim(a), { ok: false, error: "Busy: Lokkit is pulling new commits into this checkout. The checkout is still yours: go on once that call has answered." });
	assert.equal(sessions.holdFor(a, "commit"), "Busy: Lokkit is pulling new commits into this checkout.");
	assert.deepEqual(checkout().waiting, []);
	own();
	own();
	await Promise.resolve();
	assert.equal((checkout().holder as { thread: string }).thread, a);
	assert.equal(sessions.holds(a), true);
	assert.deepEqual(released, [`${PROJECT} ${b}`], "the claim never ended");
	status(a, "idle");
	assert.deepEqual(checkout().holder, { lokkit: "merge" });
	(await merge)!();
	assert.equal(checkout().holder, undefined);
});

test("git, rule 5: a turn that ends during the move ends the claim, not the hold; what it changed is looked at after the move, and the merge that waited goes next", async (t) => {
	for (const end of ["idle", "close", "exit"] as const) {
		const { sessions, a, b, status, last, checkout, released } = await checkoutFixture(t);
		assert.ok(sessions.claim(a).ok);
		const merge = sessions.waitForCheckout(PROJECT, { build: "b-000000000001" }, 1);
		const release = sessions.holdFor(a, "switch");
		assert.ok(typeof release !== "string");
		if (end === "idle") status(a, "idle");
		else if (end === "close") await sessions.close(1, a);
		else last(a).done = true; // The driver's exit code is there before anyone heard of it.
		if (end !== "exit") assert.equal(sessions.holds(a), false);
		if (end !== "exit") assert.deepEqual(checkout().holder, { lokkit: "switch" }, end);
		assert.equal(sessions.claim(b).ok, false, "nobody gets the checkout before the move is over");
		status(b, "idle");
		await Promise.resolve();
		assert.deepEqual(released, [], "never during the move");
		release();
		assert.deepEqual(checkout().holder, { lokkit: "merge" }, end);
		await Promise.resolve();
		assert.deepEqual(released, [`${PROJECT} ${a}`], end);
		(await merge)!();
		assert.equal(last(b).sent.at(-1), CHECKOUT_FREE);
		await Promise.resolve();
		assert.equal(released.length, 1, "once");
	}
});

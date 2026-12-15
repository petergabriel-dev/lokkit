import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { serve } from "./api.ts";
import type { DriverSession } from "./claude.ts";
import { EMPTY_PROJECT_STATE, refused, type AgentInput, type Cli, type WindowMethod } from "./policy.ts";
import { Peer, type Port } from "./rpc.ts";
import type { StartDriver } from "./sessions.ts";

// The server's side of the protocol, driven as the Electron process drives it, over ports joined in
// memory. The agents are fake: a script that answers --version and the sign-in status, then waits on
// stdin, started detached by a fake driver, so ending sessions runs for real.
const FAKE_AGENT = `#!/bin/sh
if [ "$1" = "--version" ]; then echo "9.9.9"; exit 0; fi
case "$*" in
  "auth status"|"login status") exit 0 ;;
  "auth login"|"login") echo "Done"; exit 0 ;;
  *"mcp list --json"*) echo "[]"; exit 0 ;;
esac
exec cat
`;
// A real folder that isn't temp: checkProject refuses temp folders.
const PROJECT = realpathSync(fileURLToPath(new URL("../../..", import.meta.url)));
const PROMPTS = { discuss: "D", plan: "P", combined: "C", build: "B" };

function pair(): [Port, Port, () => void] {
	const sides = [0, 1].map(() => ({ message: [] as ((m: unknown) => void)[], close: [] as (() => void)[], open: true }));
	const port = (me: number): Port => ({
		send: (message) => {
			if (!sides[me]!.open) return;
			const copy = JSON.parse(JSON.stringify(message));
			queueMicrotask(() => sides[1 - me]!.message.forEach((h) => h(copy)));
		},
		onMessage: (h) => void sides[me]!.message.push(h),
		onClose: (h) => void sides[me]!.close.push(h),
	});
	const close = () => sides.forEach((s) => {
		if (!s.open) return;
		s.open = false;
		s.close.forEach((h) => h());
	});
	return [port(0), port(1), close];
}

interface Launch {
	cli: Cli;
	input: AgentInput;
	pid: number;
	sent: string[];
	stops: number;
	/** Ends the agent on its own, as a crash does. */
	end(): void;
}

function setup(t: TestContext) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "lk-api-")));
	for (const name of ["claude", "codex"]) {
		writeFileSync(join(dir, name), FAKE_AGENT);
		chmodSync(join(dir, name), 0o755);
	}
	const launches: Launch[] = [];
	const fake = (cli: Cli): StartDriver => (input, onEvent) => {
		const child = spawn(input.bin, [], { cwd: input.cwd, detached: true, stdio: ["pipe", "ignore", "ignore"] });
		let exitCode: number | null = null;
		const exited = new Promise<void>((resolve) => child.on("exit", (code) => {
			exitCode = code;
			resolve();
		}));
		const launch: Launch = { cli, input, pid: child.pid!, sent: [], stops: 0, end: () => child.stdin.end() };
		launches.push(launch);
		onEvent({ type: "conversation", id: input.conversation ?? randomUUID() });
		onEvent({ type: "status", status: "idle" });
		const driver: DriverSession = {
			pid: child.pid,
			get exitCode() {
				return exitCode;
			},
			send(text) {
				launch.sent.push(text);
				onEvent({ type: "user", id: `user-${launch.sent.length}`, text });
			},
			async stop() {
				launch.stops += 1;
			},
			answer: (question) => question === "ask-1",
			history: async () => [{ type: "user", id: "earlier", text: "an earlier message" }],
			async close() {
				child.stdin.end();
				await exited;
			},
			exited,
		};
		return driver;
	};
	const [electronSide, serverSide, close] = pair();
	const server = serve({
		port: serverSide,
		prompts: PROMPTS,
		env: {
			PATH: "/usr/bin:/bin", HOME: process.env.HOME, CLAUDE_CONFIG_DIR: join(dir, "claude-config"), CODEX_HOME: join(dir, "codex-home"),
			LOKKIT_CLAUDE_BIN: join(dir, "claude"), LOKKIT_CODEX_BIN: join(dir, "codex"),
		},
		execPath: process.execPath,
		relay: "/lokkit/out/main/mcp.js",
		pluginDir: join(dir, "plugin"),
		skills: [],
		drivers: { claude: fake("claude"), codex: fake("codex") },
		worktrees: { root: join(dir, "worktrees"), temps: [] },
	});
	const electron = new Peer(electronSide);
	const events: { event: string; payload: Record<string, unknown> }[] = [];
	for (const event of ["session:event", "session:exit", "auth:line", "state:changed", "notify"]) {
		electron.on(event, (payload) => events.push({ event, payload: payload as Record<string, unknown> }));
	}
	const userData = join(dir, "data");
	t.after(async () => {
		close();
		await server.shutdown();
		rmSync(dir, { recursive: true, force: true });
	});
	// `null` for a window with no project.
	const call = (method: WindowMethod, owner: number, payload?: unknown, project: string | null = PROJECT) => electron.request(method, { owner, project: project ?? undefined, payload });
	const until = async (check: () => boolean, what: string) => {
		for (const deadline = Date.now() + 10_000; Date.now() < deadline;) {
			if (check()) return;
			await new Promise((r) => setTimeout(r, 20));
		}
		assert.fail(`timed out waiting for ${what}`);
	};
	return { dir, userData, electron, server, close, launches, events, call, until };
}

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

test("api: every window method is refused before init, and init opens the data folder and the socket once", async (t) => {
	const { userData, electron, call } = setup(t);
	for (const method of ["session:start", "session:send", "session:history", "auth:status", "auth:login", "state:get"] as const) {
		assert.deepEqual(await call(method, 1, {}), refused(method), method);
	}
	const start = performance.now();
	assert.deepEqual(await electron.request("init", { userData }), { ok: true });
	const took = performance.now() - start;
	assert.ok(took < 500, `init took ${took.toFixed(1)} ms`);
	assert.equal(statSync(userData).mode & 0o777, 0o700);
	assert.ok(statSync(join(userData, "run", "mcp.sock")).isSocket());
	assert.equal(statSync(join(userData, "run", "mcp.sock")).mode & 0o777, 0o600);
	assert.deepEqual(await electron.request("init", { userData }), { ok: false, error: "Lokkit refused that request." }, "a second init");
	assert.deepEqual(await electron.request("init", { userData: 7 }), { ok: false, error: "Lokkit refused that request." });
});

test("api: init answers the error when the socket can't be opened", async (t) => {
	const { dir, electron } = setup(t);
	// macOS allows about 100 bytes in a socket path.
	const result = await electron.request("init", { userData: join(dir, "x".repeat(120)) }) as { ok: boolean; error?: string };
	assert.equal(result.ok, false);
	assert.match(result.error!, /100 bytes/);
});

test("api: bad payloads and bad params are refused with each method's refusal, and start nothing", async (t) => {
	const { userData, electron, call, launches } = setup(t);
	await electron.request("init", { userData });
	const bad = { bogus: 1 };
	for (const method of ["session:start", "session:switch-to-plan", "session:close", "session:send", "session:answer", "session:history", "auth:status", "auth:login"] as const) {
		assert.deepEqual(await call(method, 1, bad), refused(method), method);
	}
	assert.equal(await call("session:stop", 1, bad), undefined);
	// Params the Electron process didn't shape.
	for (const params of [undefined, null, "x", { owner: "1", payload: {} }, { owner: -1, payload: {} }, { owner: 1.5, payload: {} }, { owner: 1, project: 3, payload: {} }]) {
		assert.deepEqual(await electron.request("session:start", params), refused("session:start"), JSON.stringify(params));
	}
	assert.deepEqual(await call("session:start", 1, { cli: "claude", mode: "discuss" }, null), { ok: false, error: "Open a project first." });
	assert.deepEqual(await call("state:get", 1, undefined, null), EMPTY_PROJECT_STATE);
	assert.equal(launches.length, 0);
});

test("api: a session's methods reach its owner's session, and its events carry the owner", async (t) => {
	const { userData, electron, call, launches, events, until } = setup(t);
	await electron.request("init", { userData });
	const started = await call("session:start", 7, { cli: "claude", mode: "discuss" }) as { ok: true; session: { id: string } };
	assert.equal(started.ok, true, JSON.stringify(started));
	const { id } = started.session;
	await until(() => events.some((e) => e.event === "session:event" && e.payload.id === id), "the session's first event");
	assert.ok(events.filter((e) => e.event === "session:event").every((e) => e.payload.owner === 7));

	// Another window's owner can't reach it.
	assert.equal(await call("session:send", 8, { id, text: "not mine" }), false);
	assert.equal(await call("session:send", 7, { id, text: "hello" }), true);
	assert.deepEqual(launches[0]!.sent, ["hello"]);
	// The first message saves the thread, and the state is pushed and read.
	await until(() => events.some((e) => e.event === "state:changed" && e.payload.project === PROJECT), "the state");
	const state = await call("state:get", 7) as { threads: { id: string }[] };
	assert.ok(state.threads.some((thread) => thread.id === id));

	assert.equal(await call("session:stop", 7, { id }), undefined);
	assert.equal(launches[0]!.stops, 1);
	assert.equal(await call("session:answer", 7, { id, questionId: "ask-1", answers: { q: "a" } }), true);
	assert.deepEqual(await call("session:history", 7, { id }), [{ type: "user", id: "earlier", text: "an earlier message" }]);
	assert.equal(await call("session:close", 7, { id }), true);
	assert.equal(alive(launches[0]!.pid), false);

	// An agent that ends on its own: its exit goes to its owner (a closed one's doesn't, as before M8a).
	const other = await call("session:start", 7, { cli: "codex", mode: "discuss" }) as { ok: true; session: { id: string } };
	launches[1]!.end();
	await until(() => events.some((e) => e.event === "session:exit" && e.payload.id === other.session.id), "the exit");
	assert.deepEqual(events.filter((e) => e.event === "session:exit").map((e) => e.payload), [{ owner: 7, id: other.session.id, exitCode: 0 }]);
});

test("api: sign-in status and login, whose lines carry the owner", async (t) => {
	const { userData, electron, call, events } = setup(t);
	await electron.request("init", { userData });
	assert.deepEqual(await call("auth:status", 3, { cli: "claude" }), { signedIn: true });
	assert.deepEqual(await call("auth:login", 3, { cli: "codex" }), { signedIn: true });
	assert.deepEqual(events.filter((e) => e.event === "auth:line").map((e) => e.payload), [{ owner: 3, cli: "codex", text: "Done" }]);
});

test("api: owner:closed ends that window's sessions only", async (t) => {
	const { userData, electron, call, launches, until } = setup(t);
	await electron.request("init", { userData });
	await call("session:start", 1, { cli: "claude", mode: "discuss" });
	await call("session:start", 2, { cli: "codex", mode: "plan" });
	assert.equal(launches.length, 2);
	assert.equal(await electron.request("owner:closed", { owner: 1, final: true }), true);
	await until(() => !alive(launches[0]!.pid), "window 1's agent to end");
	assert.equal(alive(launches[1]!.pid), true);
	assert.equal(await electron.request("owner:closed", { owner: "2" }), false);
});

test("api: the port closing ends every session and removes the socket; shutdown runs once", async (t) => {
	const { userData, electron, call, launches, server, close } = setup(t);
	await electron.request("init", { userData });
	await call("session:start", 1, { cli: "claude", mode: "discuss" });
	const socket = join(userData, "run", "mcp.sock");
	assert.ok(existsSync(socket));
	close();
	const first = server.shutdown();
	assert.equal(server.shutdown(), first, "the same shutdown");
	await first;
	assert.equal(alive(launches[0]!.pid), false);
	assert.equal(existsSync(socket), false);
	// After shutdown, requests are refused (here the port is closed, so they reject).
	await assert.rejects(electron.request("state:get", { owner: 1 }));
});

test("api: a shutdown request ends sessions and refuses window methods after it", async (t) => {
	const { userData, electron, call, launches } = setup(t);
	await electron.request("init", { userData });
	await call("session:start", 1, { cli: "claude", mode: "discuss" });
	await electron.request("shutdown");
	assert.equal(alive(launches[0]!.pid), false);
	assert.deepEqual(await call("session:start", 1, { cli: "claude", mode: "discuss" }), refused("session:start"));
	assert.equal(launches.length, 1);
});

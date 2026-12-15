import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test, type TestContext } from "node:test";
import { TOOL_NAMES } from "../../mcp/tools.ts";
import { Channel, MAX_CONNECTIONS, MAX_LINE_BYTES, newToken } from "./channel.ts";
import { MAX_PLAN_BYTES } from "./plans.ts";
import { Store } from "./store.ts";
import { callTool, type ToolSession } from "./tools.ts";

const SRC = join(import.meta.dirname, "..", "..");
const RELAY = join(SRC, "mcp", "server.ts");
const THREAD = "11111111-1111-4111-8111-111111111111";
const UNREACHABLE = "Lokkit's app can't be reached, so nothing was saved.";

const plan = (pad = "") => `# Big plan\n\n## Section 1\nx${pad}\n## Section 2\nx\n## Section 3\nx\n## Section 4 — Tasks\n- [ ] one\n## Section 5\nx\n`;

async function setup(t: TestContext, options: { idleMs?: number } = {}) {
	// Short: macOS allows about 100 bytes in a socket path.
	const base = mkdtempSync(join(tmpdir(), "lk-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const project = join(base, "p");
	mkdirSync(project);
	const store = new Store(join(base, "s"));
	const token = newToken();
	const sessions = new Map<string, ToolSession>([[token, { id: THREAD, project, mode: "plan", cwd: project }]]);
	const threads: [string, string][] = [];
	const channel = new Channel<ToolSession>({
		session: (value) => sessions.get(value),
		call: (session, tool, args) => callTool(store, session, tool, args),
		thread: (session, id) => threads.push([session.id, id]),
	}, options);
	const path = join(base, "run", "mcp.sock");
	await channel.listen(path);
	t.after(() => channel.close());
	return { base, project, store, token, sessions, channel, path, threads };
}

/** Sends raw bytes on one connection; resolves with the reply line, or null if closed without one. */
function raw(path: string, payload: string | Buffer, end = false): Promise<string | null> {
	return new Promise((resolve, reject) => {
		const socket = connect(path);
		let data = "";
		socket.setEncoding("utf8");
		socket.on("error", reject);
		socket.on("data", (chunk) => (data += chunk));
		socket.on("close", () => resolve(data.includes("\n") ? data.slice(0, data.indexOf("\n")) : null));
		socket.on("connect", () => (end ? socket.end(payload) : socket.write(payload)));
	});
}

const request = (token: string, tool: string, args: unknown, extra: object = {}) => `${JSON.stringify({ v: 1, token, tool, arguments: args, ...extra })}\n`;
const errorText = (line: string | null) => {
	assert.ok(line, "expected a reply");
	const reply = JSON.parse(line);
	assert.equal(reply.isError, true);
	return reply.content[0].text as string;
};

/** Runs the relay as the CLIs will, on this Node, and talks JSON-RPC to it on stdio. */
function relay(t: TestContext, env: Record<string, string>) {
	const child = spawn(process.execPath, [RELAY], { env: { PATH: process.env.PATH ?? "", ...env }, stdio: ["pipe", "pipe", "pipe"] });
	t.after(() => child.kill());
	const waiting = new Map<number, (message: Record<string, unknown>) => void>();
	const stdout: string[] = [];
	createInterface({ input: child.stdout }).on("line", (line) => {
		stdout.push(line);
		const message = JSON.parse(line);
		waiting.get(message.id)?.(message);
	});
	let next = 1;
	const rpc = (method: string, params?: unknown) =>
		new Promise<Record<string, unknown>>((resolve) => {
			const id = next++;
			waiting.set(id, resolve);
			child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) })}\n`);
		});
	return { child, rpc, stdout };
}

test("listen: a 0700 folder, a 0600 socket at a path, removed on close; a stale socket is replaced", async (t) => {
	const { channel, path, base } = await setup(t);
	assert.equal(statSync(join(base, "run")).mode & 0o777, 0o700);
	assert.ok(statSync(path).isSocket());
	assert.equal(statSync(path).mode & 0o777, 0o600);
	await channel.close();
	assert.deepEqual(readdirSync(join(base, "run")), []);

	// A socket file left by a crash.
	const stale = createServer();
	await new Promise<void>((resolve) => stale.listen(path, resolve));
	await new Promise<void>((resolve) => stale.close(() => resolve()));
	const again = new Channel({ session: () => undefined, call: async () => ({ content: [] }) });
	try {
		await again.listen(path);
		assert.equal(again.path, path);
	} finally {
		await again.close();
	}
});

test("listen refuses a long path and anything but a socket at the path", async (t) => {
	const base = mkdtempSync(join(tmpdir(), "lk-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const channel = new Channel({ session: () => undefined, call: async () => ({ content: [] }) });
	await assert.rejects(channel.listen(join(base, "x".repeat(120), "mcp.sock")), /over 100 bytes/);
	const file = join(base, "mcp.sock");
	writeFileSync(file, "keep");
	await assert.rejects(channel.listen(file), /Something other than/);
	assert.equal(readFileSync(file, "utf8"), "keep");
});

test("the relay answers initialize, ping and tools/list itself and forwards tools/call through the socket", async (t) => {
	const { path, token, store, project, threads } = await setup(t);
	const { rpc, child, stdout } = relay(t, { LOKKIT_SOCKET: path, LOKKIT_TOKEN: token });
	const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
	assert.deepEqual(init.result, { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "lokkit", version: "0.0.0" } });
	assert.deepEqual((await rpc("ping")).result, {});
	const list = (await rpc("tools/list")).result as { tools: { name: string }[] };
	assert.deepEqual(list.tools.map((tool) => tool.name), [...TOOL_NAMES]);
	const saved = (await rpc("tools/call", { name: "save_plan", arguments: { text: plan() } })).result as { content: { text: string }[]; isError?: boolean };
	assert.equal(saved.isError, undefined);
	assert.equal(JSON.parse(saved.content[0]!.text).saved, true);
	assert.equal(store.snapshot(project).plans[0]!.thread, THREAD);
	const refused = (await rpc("tools/call", { name: "clear_plan", arguments: { id: "nope" } })).result as { isError?: boolean };
	assert.equal(refused.isError, true);
	assert.equal(((await rpc("resources/list")).error as { code: number }).code, -32601);
	assert.deepEqual(threads, []); // Claude's calls name no thread
	// stdout is protocol messages only.
	for (const line of stdout) assert.equal(JSON.parse(line).jsonrpc, "2.0");
	child.stdin.end();
	assert.equal(await new Promise((resolve) => child.on("exit", resolve)), 0);
});

test("the relay sends its last reply in full when its input closes during the call", async (t) => {
	const { path, token } = await setup(t);
	const { rpc, child } = relay(t, { LOKKIT_SOCKET: path, LOKKIT_TOKEN: token });
	const text = plan("y".repeat(MAX_PLAN_BYTES - Buffer.byteLength(plan())));
	await rpc("tools/call", { name: "save_plan", arguments: { text } });
	const exited = new Promise((resolve) => child.on("exit", resolve));
	// A 256 KiB reply is more than the pipe holds, so it's still being written when the call ends.
	const reply = rpc("tools/call", { name: "get_plan", arguments: {} });
	child.stdin.end();
	assert.equal(await exited, 0);
	const read = await Promise.race([reply, new Promise<null>((resolve) => setTimeout(() => resolve(null), 500))]);
	assert.ok(read, "the reply arrived");
	assert.equal((read.result as { content: { text: string }[] }).content[1]!.text, text);
});

test("the relay's error result when the app can't be reached; it writes nothing", async (t) => {
	const base = mkdtempSync(join(tmpdir(), "lk-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	for (const env of [{ LOKKIT_SOCKET: join(base, "none.sock"), LOKKIT_TOKEN: newToken() }, {}] as Record<string, string>[]) {
		const { rpc } = relay(t, env);
		const result = (await rpc("tools/call", { name: "save_plan", arguments: { text: plan() } })).result as { content: { text: string }[]; isError: boolean };
		assert.deepEqual(result, { content: [{ type: "text", text: UNREACHABLE }], isError: true });
	}
	assert.deepEqual(readdirSync(base), []);
});

test("the relay forwards Codex's thread id from a call's _meta, and only a UUID", async (t) => {
	const { path, token, threads } = await setup(t);
	const codex = "9f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f";
	const { rpc } = relay(t, { LOKKIT_SOCKET: path, LOKKIT_TOKEN: token });
	await rpc("tools/call", { name: "list_plans", arguments: {}, _meta: { threadId: codex, sessionId: "8e0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d" } });
	await rpc("tools/call", { name: "list_plans", arguments: {}, _meta: { threadId: "not-a-uuid" } });
	await rpc("tools/call", { name: "list_plans", arguments: {}, _meta: { threadId: 7 } });
	await rpc("tools/call", { name: "list_plans", arguments: {} });
	assert.deepEqual(threads, [[THREAD, codex]]);
});

test("the channel refuses an unknown token, invalid JSON, extra keys and a bad thread id, saving nothing", async (t) => {
	const { path, token, store, project, sessions, threads } = await setup(t);
	assert.match(errorText(await raw(path, request(newToken(), "list_plans", {}))), /doesn't know this session/);
	assert.match(errorText(await raw(path, "{not json\n")), /not JSON/);
	assert.match(errorText(await raw(path, request(token, "save_plan", { text: plan() }, { session: THREAD }))), /unknown key "session"/);
	assert.match(errorText(await raw(path, `${JSON.stringify({ v: 2, token, tool: "list_plans", arguments: {} })}\n`)), /version/);
	assert.match(errorText(await raw(path, `${JSON.stringify({ v: 1, token: "short", tool: "list_plans", arguments: {} })}\n`)), /token/);
	assert.match(errorText(await raw(path, `${JSON.stringify({ v: 1, token, tool: "list_plans" })}\n`)), /arguments are missing/);
	assert.match(errorText(await raw(path, request(token, "list_plans", {}, { thread: "../x" }))), /thread id isn't a UUID/);
	assert.match(errorText(await raw(path, request(token, "list_plans", {}, { trace: {} }))), /unknown key "trace"/);
	// An unknown token never reaches the thread handler.
	assert.match(errorText(await raw(path, request(newToken(), "list_plans", {}, { thread: THREAD }))), /doesn't know this session/);
	assert.deepEqual(threads, []);
	// A session that ended loses its token.
	sessions.clear();
	assert.match(errorText(await raw(path, request(token, "save_plan", { text: plan() }))), /doesn't know this session/);
	assert.deepEqual(store.snapshot(project).plans, []);
});

test("the channel refuses a line over 1 MiB", async (t) => {
	const { path, token } = await setup(t);
	const big = request(token, "check_plan", { text: "x".repeat(MAX_LINE_BYTES) });
	assert.match(errorText(await raw(path, big)), /over 1048576 bytes/);
});

test("the channel answers a client that closes its side after the line, and drops one that never finishes", async (t) => {
	const { path, token } = await setup(t, { idleMs: 200 });
	const reply = await raw(path, request(token, "list_plans", {}), true);
	assert.deepEqual(JSON.parse(reply!).content.length, 1);
	assert.equal(await raw(path, '{"v":1', true), null);
	// Idle: no newline, no close, so the channel closes it after the idle time.
	const started = Date.now();
	assert.equal(await raw(path, '{"v":1'), null);
	assert.ok(Date.now() - started >= 150);
});

test(`the channel refuses connection ${MAX_CONNECTIONS + 1}`, async (t) => {
	const { path, token } = await setup(t);
	const open = await Promise.all(Array.from({ length: MAX_CONNECTIONS }, () => new Promise<ReturnType<typeof connect>>((resolve) => {
		const socket = connect(path, () => resolve(socket));
	})));
	t.after(() => open.forEach((socket) => socket.destroy()));
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.match(errorText(await raw(path, request(token, "list_plans", {}))), /too many calls/);
	open.forEach((socket) => socket.destroy());
	await new Promise((resolve) => setTimeout(resolve, 50));
	// Answered connections are released: more calls in a row than the limit all succeed.
	for (let i = 0; i < MAX_CONNECTIONS + 6; i++) {
		assert.equal(JSON.parse((await raw(path, request(token, "list_plans", {})))!).isError, undefined, `call ${i + 1}`);
	}
});

test("a 256 KiB plan saves and reads back through the socket in under 200 ms", async (t) => {
	const { path, token } = await setup(t);
	const text = plan("y".repeat(MAX_PLAN_BYTES - Buffer.byteLength(plan())));
	assert.equal(Buffer.byteLength(text), MAX_PLAN_BYTES);
	const times: number[] = [];
	let id = "";
	for (let i = 0; i < 5; i++) {
		const started = performance.now();
		const saved = JSON.parse((await raw(path, request(token, "save_plan", { text })))!);
		const read = JSON.parse((await raw(path, request(token, "get_plan", {})))!);
		times.push(performance.now() - started);
		id = JSON.parse(saved.content[0].text).plan.id;
		assert.equal(read.content[1].text, text);
	}
	assert.match(id, /^p-/);
	assert.ok(Math.max(...times) < 200, `round trips took ${times.map((ms) => ms.toFixed(1)).join(", ")} ms`);
});

test("invariant 7: only channel.ts creates a server, it listens on a path, and nothing in src/ imports http, https, http2 or dgram", () => {
	const files = readdirSync(SRC, { recursive: true }).map(String).filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !/\.test\.[jt]sx?$/.test(f));
	assert.ok(files.length > 10);
	const servers: string[] = [];
	for (const file of files) {
		const source = readFileSync(join(SRC, file), "utf8");
		assert.doesNotMatch(source, /["'](?:node:)?(?:http|https|http2|dgram|tls)["']/, file);
		if (/createServer|new\s+(?:net\.)?Server\s*\(/.test(source)) servers.push(file);
		// Any other listen call is the channel's, given the socket path.
		if (file !== join("app", "main", "channel.ts")) {
			for (const call of source.match(/\w*\.listen\s*\([^)]*\)/g) ?? []) assert.equal(call, "channel.listen(SOCKET)", file);
		}
	}
	assert.deepEqual(servers, [join("app", "main", "channel.ts")]);
	assert.deepEqual(readFileSync(join(SRC, "app", "main", "channel.ts"), "utf8").match(/\.listen\s*\([^,)]*/g), [".listen(path"]);
	// Since M8a the server process opens the socket (api.ts); the Electron process listens on nothing.
	assert.match(readFileSync(join(SRC, "app", "main", "api.ts"), "utf8"), /const SOCKET = join\(userData, "run", "mcp\.sock"\);/);
	assert.doesNotMatch(readFileSync(join(SRC, "app", "main", "main.ts"), "utf8"), /\.listen\s*\(/);
});

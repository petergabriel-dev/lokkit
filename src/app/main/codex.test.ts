import { strict as assert } from "node:assert";
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { asyncCard, codexLimits, codexSignIn, itemEvents, readCodexUsage, startCodex, unwrapShell, type CodexDeps } from "./codex.ts";
import { commandsBelow, endProcesses } from "./sessions.ts";
import { CODEX_DISABLED_FEATURES, codexLaunch, SANDBOX_EXEC, sandboxProfile, type AgentInput, type ChatEvent } from "./policy.ts";

// The Codex driver against a fake app-server script in a temp folder: no test starts `codex`.
const THREAD = "0b5c6d7e-8f90-4a1b-9c2d-3e4f5a6b7c8d";
const DATA = "/Users/someone/Library/Application Support/Lokkit";
const dir = mkdtempSync(join(tmpdir(), "lk-codex-"));
after(() => rmSync(dir, { recursive: true, force: true }));

// Speaks the app-server's JSON-RPC; what each turn does depends on its text.
const SERVER = String.raw`
const THREAD = ${JSON.stringify(THREAD)};
const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const note = (method, params) => out({ method, params: { threadId: THREAD, ...params } });
const waiting = new Map();
let turns = 0, interrupt, heard = false;
const item = (turnId, it) => { note("item/started", { turnId, item: { ...it, status: "inProgress" } }); note("item/completed", { turnId, item: it, completedAtMs: 1 }); };
const say = (turnId, text) => item(turnId, { type: "agentMessage", id: "msg-" + turnId, text });
const ask = (method, params) => new Promise((resolve) => { const id = "srv-" + Math.random(); waiting.set(id, resolve); out({ id, method, params }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function turn(id, text, params) {
	note("turn/started", { turn: { id, status: "inProgress", items: [] } });
	let status = "completed";
	if (text === "hello") {
		await sleep(80);
		note("item/agentMessage/delta", { turnId: id, itemId: "msg-" + id, delta: "Hel" });
		note("item/agentMessage/delta", { turnId: id, itemId: "msg-" + id, delta: "lo" });
		say(id, "Hello.");
	} else if (text === "tool") {
		item(id, { type: "commandExecution", id: "cmd-1", command: "/bin/zsh -lc 'ls -la'", cwd: "/p", commandActions: [], status: "completed", exitCode: 0, aggregatedOutput: "a\nb" });
		item(id, { type: "commandExecution", id: "cmd-2", command: "false", cwd: "/p", commandActions: [], status: "completed", exitCode: 1, aggregatedOutput: "" });
		item(id, { type: "fileChange", id: "fc-1", status: "completed", changes: [{ path: "/p/a.ts", kind: { type: "update" }, diff: "-x\n+y" }] });
		item(id, { type: "commandExecution", id: "cmd-4", command: "/bin/zsh -lc \"cd src &&\nnpm test\"", cwd: "/p", commandActions: [], status: "completed", exitCode: 0, aggregatedOutput: "" });
	} else if (text === "approve") {
		const a = await ask("item/commandExecution/requestApproval", { threadId: THREAD, turnId: id, itemId: "cmd-3" });
		const b = await ask("account/chatgptAuthTokens/refresh", { reason: "unauthorized" });
		say(id, "approval=" + JSON.stringify(a) + " refresh=" + JSON.stringify(b));
	} else if (text === "ask") {
		const a = await ask("item/tool/requestUserInput", { threadId: THREAD, turnId: id, itemId: "q-1", isBlocking: true, questions: [{ id: "colour", header: "Colour", question: "Which colour?", options: [{ label: "Red", description: "" }, { label: "Blue", description: "" }] }] });
		say(id, "answer=" + JSON.stringify(a));
	} else if (text.startsWith("async")) {
		// As Codex 0.175 does (row 71): an agent message with async questions, then a sleep until the turn ends.
		const questions = { asyncask: [{ title: "Which colour?", options: ["Red", "Blue"] }], asyncdelta: [{ title: "Which colour?", options: ["Red", "Blue"] }],
			asyncend: [{ title: "Which colour?", options: ["Red", "Blue"] }], asyncwide: [{ title: "Which?", options: ["a", "b", "c", "d", "e"] }],
			asyncnoopt: [{ title: "Which file?", options: ["a.ts"] }, { title: "Why?" }] }[text];
		if (text === "asyncdelta") note("item/agentMessage/delta", { turnId: id, itemId: "ask-" + id, delta: "Which" });
		item(id, { type: "agentMessage", id: "ask-" + id, text: "Which colour?\n- Red\n- Blue", phase: "final_answer", delivery: "async", questions });
		if (text === "asyncend") await sleep(100);
		else if (text === "asyncask" || text === "asyncdelta") {
			await new Promise((r) => (interrupt = r));
			status = "interrupted";
		}
	} else if (text.startsWith("The user answered")) {
		say(id, "got=" + JSON.stringify(text));
	} else if (text === "long") {
		await new Promise((r) => (interrupt = r));
		status = "interrupted";
	} else if (text === "command") {
		// As Codex 0.175.0 does: the command keeps running after the interrupt, and its item never completes.
		const cmd = require("node:child_process").spawn("/bin/sleep", ["60"], { stdio: "ignore" });
		require("node:fs").writeFileSync(process.argv[2] + "/command.pid", String(cmd.pid));
		note("item/started", { turnId: id, item: { type: "commandExecution", id: "cmd-long", command: "sleep 60", cwd: "/p", commandActions: [], status: "inProgress" } });
		await new Promise((r) => (interrupt = r));
		status = "interrupted";
	} else if (text === "turnparams") {
		say(id, "turn=" + JSON.stringify({ model: params.model ?? null, effort: params.effort ?? null, plan: params.collaborationMode?.settings ?? null }));
	} else if (text === "mode") {
		say(id, "mode=" + JSON.stringify(params.collaborationMode ?? null));
	} else if (text === "garbage") {
		process.stdout.write("not json\n");
		process.stdout.write("{".repeat(1024 * 1024 + 10) + "\n");
		out({ method: "item/completed", params: { threadId: "someone-else", item: { type: "agentMessage", id: "x", text: "other thread" } } });
		out({ method: "item/completed", params: { threadId: THREAD, item: null } });
		out({ jsonrpc: "2.0" });
		say(id, "after garbage");
	} else if (text === "die") {
		process.exit(3);
	} else if (text.startsWith("shape:")) {
		say(id, "got=" + JSON.stringify(params.input.map((item) => Object.keys(item).sort().join("+") + ":" + item.type)));
	} else if (text.startsWith("/")) {
		say(id, "text=" + JSON.stringify(text));
	} else if (text.startsWith("echo:") || text.includes("\n\necho:")) {
		say(id, "got=" + JSON.stringify(text));
	}
	note("turn/completed", { turn: { id, status, items: [] } });
}
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
	const m = JSON.parse(line);
	if (m.id !== undefined && m.method === undefined) return waiting.get(m.id)?.(m.result ?? { error: m.error });
	if (m.method === "initialize") return out({ id: m.id, result: { userAgent: (process.argv.find((a) => a.startsWith("ua=")) ?? "ua=fake").slice(3) } });
	// M11c: compaction and review as Codex 0.179.0 runs them (P24, P25, R4).
	if (m.method === "thread/compact/start") {
		if (process.argv.includes("refuse")) return out({ id: m.id, error: { code: -32600, message: "compact refused" } });
		const id = "turn-" + ++turns;
		const lines = [{ id: m.id, result: {} }, { method: "turn/started", params: { threadId: THREAD, turn: { id, status: "inProgress", items: [] } } },
			{ method: "item/started", params: { threadId: THREAD, turnId: id, item: { type: "contextCompaction", id: "cc-" + id, status: "inProgress" } } },
			{ method: "item/completed", params: { threadId: THREAD, turnId: id, item: { type: "contextCompaction", id: "cc-" + id }, completedAtMs: 1 } },
			{ method: "turn/completed", params: { threadId: THREAD, turn: { id, status: "completed", items: [] } } }];
		// "onechunk": the answer and the whole turn in one write, so Lokkit reads them together (M11c T8).
		if (process.argv.includes("onechunk")) return void process.stdout.write(lines.map((l) => JSON.stringify(l) + "\n").join(""));
		for (const line of lines) out(line);
		return;
	}
	if (m.method === "review/start") {
		// The response's turn id isn't the running turn's: an interrupt with it does nothing (R4).
		out({ id: m.id, result: { turn: { id: "review-response", status: "inProgress", items: [] }, reviewThreadId: m.params.threadId } });
		return void (async () => {
			const id = "turn-" + ++turns;
			// "latestart": turn/started comes a while after the answer, so a Stop can land before the turn has an id.
			if (process.argv.includes("latestart")) await sleep(300);
			note("turn/started", { turn: { id, status: "inProgress", items: [] } });
			item(id, { type: "enteredReviewMode", id: "er-" + id, review: "current changes" });
			let status = "completed";
			if (process.argv.includes("slowreview")) {
				await new Promise((r) => (interrupt = r));
				status = "interrupted";
			} else if (process.argv.includes("failreview")) status = "failed";
			else {
				item(id, { type: "exitedReviewMode", id: "xr-" + id, review: "Looks fine." });
				say(id, "review=" + JSON.stringify(m.params));
			}
			note("turn/completed", { turn: { id, status, items: [], ...(status === "failed" ? { error: { message: "review broke" } } : {}) } });
		})();
	}
	if (m.method === "initialized") return;
	if (m.method === "config/mcpServer/reload") {
		note("mcpServer/startupStatus/updated", { name: "docs", status: m.params === undefined ? "ready" : "failed", error: null, failureReason: null });
		return out({ id: m.id, result: {} });
	}
	if (m.method === "thread/start" && process.argv.includes("servers")) {
		// Its servers start while the thread opens: before its id is known.
		for (const [name, status] of [["weather", "starting"], ["weather", "ready"], ["docs", "failed"], ["slow", "cancelled"]]) note("mcpServer/startupStatus/updated", { name, status, error: "STDERR-SECRET", failureReason: null });
		// What Codex 0.179.0 says of a server that needs the user's sign-in: never signed in to, and one whose sign-in ran out.
		note("mcpServer/startupStatus/updated", { name: "never", status: "failed", error: "The never MCP server is not logged in. Run \`codex mcp login never\`.", failureReason: null });
		note("mcpServer/startupStatus/updated", { name: "ranOut", status: "failed", error: "STDERR-SECRET", failureReason: "reauthenticationRequired" });
		return out({ id: m.id, result: { thread: { id: THREAD, turns: [] }, model: "gpt", reasoningEffort: null } });
	}
	if (m.method === "thread/start" && process.argv[2]) {
		// Started with the thread, like an MCP server: Stop must spare it.
		const relay = require("node:child_process").spawn("/bin/sleep", ["60"], { stdio: "ignore" });
		require("node:fs").writeFileSync(process.argv[2] + "/relay.pid", String(relay.pid));
	}
	if (m.method === "model/list" && process.argv.includes("models")) return out({ id: m.id, result: { nextCursor: null, data: [
		{ id: "gpt-a", model: "gpt-a", displayName: "GPT A", hidden: false, isDefault: true, defaultReasoningEffort: "low", supportedReasoningEfforts: [{ reasoningEffort: "low", description: "" }, { reasoningEffort: "ultra", description: "" }] },
		{ id: "gpt-hidden", model: "gpt-hidden", displayName: "Hidden", hidden: true, isDefault: false, supportedReasoningEfforts: [] },
		{ id: "gpt-b", model: "gpt-b", displayName: "GPT\u0007 B", hidden: false, isDefault: false, supportedReasoningEfforts: [{ reasoningEffort: "medium", description: "" }] },
	] } });
	if (m.method === "thread/start") return out({ id: m.id, result: { model: "gpt-test", reasoningEffort: "medium", thread: { id: THREAD, turns: [] } } });
	if (m.method === "thread/resume") return out({ id: m.id, result: { thread: { id: m.params.threadId, turns: [{ id: "t0", status: "completed", items: [
		{ type: "userMessage", id: "u0", content: [{ type: "text", text: "Earlier question" }] },
		{ type: "agentMessage", id: "m0", text: "Earlier answer" },
		{ type: "reasoning", id: "r0" },
		{ type: "commandExecution", id: "c0", command: "/bin/bash -c pwd", cwd: "/p", commandActions: [], status: "completed", exitCode: 0, aggregatedOutput: "/p" },
	] }] } } });
	if (m.method === "turn/start") { const id = "turn-" + ++turns; out({ id: m.id, result: { turn: { id, status: "inProgress", items: [] } } }); return void turn(id, m.params.input[0].text, m.params); }
	if (m.method === "turn/interrupt") { out({ id: m.id, result: {} }); if (m.params.turnId === "review-response") return; if (process.argv.includes("deaf") && !heard) return void (heard = true); return interrupt?.(); }
	out({ id: m.id, error: { code: -32601, message: "unknown" } });
});
`;
const script = join(dir, "app-server.cjs");
writeFileSync(script, SERVER);

function input(extra: Partial<AgentInput> = {}): AgentInput {
	return {
		mode: "home", form: "start", cwd: dir, bin: "/usr/local/bin/codex", prompt: "Discuss.",
		env: { PATH: "/usr/bin", HOME: "/Users/someone" }, session: "6f1e2d3c-4b5a-4968-8776-655443322110",
		mcp: { command: "/Applications/Lokkit.app/Contents/MacOS/Lokkit", args: ["/x/mcp.js"], env: { LOKKIT_TOKEN: "t" } },
		dataDir: DATA, codexServers: [], ...extra,
	};
}

function run(extra: Partial<AgentInput> = {}, deps: Pick<CodexDeps, "processes" | "commandTimeoutMs" | "onServer" | "onTurnEnd"> = {}, serverArgs: string[] = []) {
	const events: ChatEvent[] = [];
	const spawned: { command: string; args: string[] }[] = [];
	const session = startCodex(input(extra), {
		launch: "L",
		...deps,
		onEvent: (e) => events.push(e),
		// The sandbox rule is left out here: it can't nest under some test runners, and sandbox.test.ts runs it.
		spawn: (command, args, options) => {
			spawned.push({ command, args });
			return spawn(process.execPath, [script, ...serverArgs], options);
		},
	});
	const until = async (check: () => boolean, what: string) => {
		for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
		assert.ok(check(), `timed out waiting for ${what}: ${JSON.stringify(events.slice(-5))}`);
	};
	const idle = (n: number) => until(() => events.filter((e) => e.type === "status" && e.status === "idle").length >= n, `idle #${n}`);
	return { events, spawned, session, until, idle };
}
const without = (events: ChatEvent[], ...types: string[]) => events.filter((e) => !types.includes(e.type));
const statuses = (events: ChatEvent[]) => events.filter((e) => e.type === "status").map((e) => (e as { status: string }).status);

test("the user's servers: Codex says which started and which didn't, before the thread's id is known; keys are in no argument, and a server's error goes nowhere", async () => {
	const told: string[] = [];
	const { events, spawned, session, idle } = run({ addedServers: [{ name: "weather", command: "npx weather", env: { API_KEY: "ADDED-KEY" } }] }, { onServer: (name, now) => void told.push(`${name} ${now}`) }, ["servers"]);
	await idle(1);
	assert.deepEqual(told, ["weather ready", "docs failed", "never signIn", "ranOut signIn"]);
	session.retryServers(["docs"]);
	for (let i = 0; i < 200 && told.length < 5; i++) await new Promise((r) => setTimeout(r, 5));
	assert.equal(told[4], "docs ready", "one that didn't start is asked for again");
	await session.ready;
	assert.doesNotMatch(JSON.stringify([events, spawned, told]), /STDERR-SECRET|ADDED-KEY/);
	await session.close();
});

test("invariant 2: start runs codex app-server under the data-folder rule and reports the thread at once", async () => {
	const { events, spawned, session, idle } = run();
	await idle(1);
	assert.deepEqual(spawned, [{ command: SANDBOX_EXEC, args: ["-p", sandboxProfile([DATA]), "/usr/local/bin/codex", "app-server", ...CODEX_DISABLED_FEATURES.flatMap((f) => ["--disable", f])] }]);
	assert.deepEqual(events, [{ type: "status", status: "starting" }, { type: "conversation", id: THREAD }, { type: "status", status: "idle" }]);
	assert.ok(session.pid);
	assert.deepEqual(await session.history(), []);
	await session.close();
	assert.deepEqual(events.at(-1), { type: "status", status: "ended" });
});

test("two turns: deltas then the whole text; a message sent mid-turn is held until the turn completes", async () => {
	const { events, session, until } = run();
	// Both are sent before the thread is open: the first waits for it, the second for the first turn.
	session.send("hello");
	session.send("hello");
	await until(() => events.some((e) => e.type === "text" && e.id === "msg-turn-2") && statuses(events).at(-1) === "idle", "the second turn");
	assert.deepEqual(without(events, "status"), [
		{ type: "user", id: "L-user-1", text: "hello" },
		{ type: "user", id: "L-user-2", text: "hello" },
		{ type: "conversation", id: THREAD },
		{ type: "delta", id: "msg-turn-1", text: "Hel" },
		{ type: "delta", id: "msg-turn-1", text: "lo" },
		{ type: "text", id: "msg-turn-1", text: "Hello." },
		{ type: "delta", id: "msg-turn-2", text: "Hel" },
		{ type: "delta", id: "msg-turn-2", text: "lo" },
		{ type: "text", id: "msg-turn-2", text: "Hello." },
	]);
	assert.deepEqual(statuses(events), ["starting", "working", "working", "idle"]);
	await session.close();
});

test("tool items open running and close ok or failed, with output or a diff", async () => {
	const { events, session, idle } = run();
	await idle(1);
	session.send("tool");
	await idle(2);
	assert.deepEqual(events.filter((e) => e.type === "tool"), [
		{ type: "tool", id: "cmd-1", name: "Shell", summary: "ls -la", state: "running", detail: "a\nb" },
		{ type: "tool", id: "cmd-1", name: "Shell", summary: "ls -la", state: "ok", detail: "a\nb" },
		{ type: "tool", id: "cmd-2", name: "Shell", summary: "false", state: "running" },
		{ type: "tool", id: "cmd-2", name: "Shell", summary: "false", state: "failed" },
		{ type: "tool", id: "fc-1", name: "Edit", summary: "/p/a.ts", state: "running", diff: "--- /p/a.ts\n-x\n+y" },
		{ type: "tool", id: "fc-1", name: "Edit", summary: "/p/a.ts", state: "ok", diff: "--- /p/a.ts\n-x\n+y" },
		{ type: "tool", id: "cmd-4", name: "Shell", summary: "cd src && npm test", state: "running", command: "cd src &&\nnpm test" },
		{ type: "tool", id: "cmd-4", name: "Shell", summary: "cd src && npm test", state: "ok", command: "cd src &&\nnpm test" },
	]);
	await session.close();
});

test("chat previews: unwrapShell removes only Codex's exact shell wrapper, and keeps anything else as sent", () => {
	// Matched.
	assert.equal(unwrapShell("/bin/zsh -lc 'npm test -- --watch'"), "npm test -- --watch");
	assert.equal(unwrapShell('/bin/zsh -lc "git log --oneline -3"'), "git log --oneline -3");
	assert.equal(unwrapShell("/bin/bash -c 'echo \"hi\" | wc -c'"), 'echo "hi" | wc -c');
	assert.equal(unwrapShell(`/bin/zsh -lc "rg -n '"'^10'"\\\\.' docs"`), "rg -n '^10\\.' docs", "the logged adjacent chunks");
	assert.equal(unwrapShell('/bin/zsh -lc "echo \\$HOME \\`x\\` \\" \\\\"'), 'echo $HOME `x` " \\');
	assert.equal(unwrapShell('/bin/zsh -lc "a \\\nb"'), "a b", "backslash-newline is removed");
	assert.equal(unwrapShell('/bin/zsh -lc "a\\nb"'), "a\\nb", "any other backslash stays");
	assert.equal(unwrapShell("/usr/bin/sh -c 'x'"), "x");
	assert.equal(unwrapShell("/bin/zsh  -lc\t'cd src &&\nnpm test'"), "cd src &&\nnpm test");
	// Not matched: kept as sent.
	for (const command of [
		"bash -lc 'x'", "/bin/zsh -lc 'a' b", "/bin/fish -c 'x'", "/bin/zsh -i -c 'x'", '/bin/zsh -lc "echo $HOME"', '/bin/zsh -lc "echo `date`"',
		"/bin/zsh -lc 'unbalanced", '/bin/zsh -lc "unbalanced', "/bin/zsh -lc 'a';ls", "/bin/zsh -lc x\\ y", "/bin/zsh -lc ''", "/bin/zsh -lc", "/bin/zshx -c 'x'",
		"/bin/zsh -lc 'x' > out", "ls -la", "",
	]) assert.equal(unwrapShell(command), command, JSON.stringify(command));
});

test("chat previews: a Codex add and delete become one hunk, an update or a move is sent as it is, paths from the session's folder", () => {
	const change = (path: string, kind: unknown, diff: string) => itemEvents({ type: "fileChange", id: "f", status: "completed", changes: [{ path, kind, diff }] }, true, false, "/p/a");
	assert.deepEqual(change("/p/a/new.sh", { type: "add" }, "#!/bin/sh\n- not removed\n"), [{ type: "tool", id: "f", name: "Edit", summary: "new.sh", state: "ok", diff: "--- new.sh\n@@ -0,0 +1,2 @@\n+#!/bin/sh\n+- not removed" }]);
	assert.deepEqual(change("/p/a/old.txt", { type: "delete" }, "one\ntwo"), [{ type: "tool", id: "f", name: "Edit", summary: "old.txt", state: "ok", diff: "--- old.txt\n@@ -1,2 +0,0 @@\n-one\n-two" }]);
	const update = "@@ -1,1 +1,1 @@\n-x\n+y";
	assert.deepEqual(change("/p/a/src/x.ts", { type: "update", move_path: null }, update), [{ type: "tool", id: "f", name: "Edit", summary: "src/x.ts", state: "ok", diff: `--- src/x.ts\n${update}` }]);
	const moved = `${update}\nMoved to: /p/a/src/y.ts`;
	assert.equal((change("/p/a/src/x.ts", { type: "update", move_path: "/p/a/src/y.ts" }, moved)[0] as { diff: string }).diff, `--- src/x.ts\n${moved}`);
	assert.equal((change("/p/a/x", { type: "add" }, "@@ -0,0 +1,1 @@\n+x")[0] as { diff: string }).diff, "--- x\n@@ -0,0 +1,1 @@\n+x", "an add that already has a hunk is sent as it is");
	for (const kind of [undefined, { type: "rename" }, "add"]) assert.equal((change("/p/a/x", kind, "plain")[0] as { diff: string }).diff, "--- x\nplain", JSON.stringify(kind));
	assert.deepEqual(change("/p/ab/x", { type: "add" }, "y"), [{ type: "tool", id: "f", name: "Edit", summary: "/p/ab/x", state: "ok", diff: "--- /p/ab/x\n@@ -0,0 +1,1 @@\n+y" }], "a sibling folder stays whole");
	const two = itemEvents({ type: "fileChange", id: "f", status: "completed", changes: [{ path: "/p/a/a", kind: { type: "add" }, diff: "a" }, { path: "/q/b", kind: { type: "delete" }, diff: "b\n" }] }, true, false, "/p/a");
	assert.deepEqual(two, [{ type: "tool", id: "f", name: "Edit", summary: "a, /q/b", state: "ok", diff: "--- a\n@@ -0,0 +1,1 @@\n+a\n--- /q/b\n@@ -1,1 +0,0 @@\n-b" }]);
	// A command keeps its summary unwrapped and carries the whole text only when the line doesn't show it all.
	const run = (command: string) => itemEvents({ type: "commandExecution", id: "c", command, status: "inProgress" }, false, false, "/p/a")[0];
	assert.deepEqual(run("/bin/zsh -lc 'ls -la'"), { type: "tool", id: "c", name: "Shell", summary: "ls -la", state: "running" });
	assert.deepEqual(run("/bin/zsh -lc 'echo  a'"), { type: "tool", id: "c", name: "Shell", summary: "echo  a", state: "running", command: "echo  a" });
	assert.deepEqual(run("bash -lc 'x\ny'"), { type: "tool", id: "c", name: "Shell", summary: "bash -lc 'x\ny'", state: "running", command: "bash -lc 'x\ny'" });
});

test("invariant 6: an approval request is declined with a notice, and a credentials request gets an error", async () => {
	const { events, session, idle } = run();
	await idle(1);
	session.send("approve");
	await idle(2);
	const reply = events.find((e) => e.type === "text");
	assert.deepEqual(reply, { type: "text", id: "msg-turn-1", text: 'approval={"decision":"decline"} refresh={"error":{"code":-32601,"message":"Lokkit doesn\'t handle account/chatgptAuthTokens/refresh"}}' });
	assert.ok(events.some((e) => e.type === "notice" && e.text.includes("declined")));
	await session.close();
});

test("a requestUserInput question becomes a card and the answer goes back by question id", async () => {
	const { events, session, idle, until } = run();
	await idle(1);
	session.send("ask");
	await until(() => events.some((e) => e.type === "question"), "the question");
	const card = events.find((e) => e.type === "question")!;
	assert.deepEqual(card, { type: "question", id: "L-ask-2", questions: [{ question: "Which colour?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "" }, { label: "Blue", description: "" }] }] });
	assert.equal(statuses(events).at(-1), "waiting");
	assert.equal(session.answer("L-ask-9", { "Which colour?": "Blue" }), false);
	assert.equal(session.answer("L-ask-2", { "Which colour?": "Blue" }), true);
	await idle(2);
	assert.deepEqual(events.find((e) => e.type === "text"), { type: "text", id: "msg-turn-1", text: 'answer={"answers":{"colour":{"answers":["Blue"]}}}' });
	await session.close();
});

const COLOUR_CARD = { type: "question", id: "L-ask-2", questions: [{ question: "Which colour?", header: "", multiSelect: false, options: [{ label: "Red", description: "" }, { label: "Blue", description: "" }] }] };
const notices = (events: ChatEvent[]) => events.filter((e) => e.type === "notice").map((e) => (e as { text: string }).text);

test("row 71: an async question is a card and waiting; the answer ends the turn quietly and goes as the next turn", async () => {
	const { events, session, idle, until } = run();
	await idle(1);
	session.send("asyncask");
	await until(() => events.some((e) => e.type === "question"), "the card");
	assert.deepEqual(events.find((e) => e.type === "question"), COLOUR_CARD);
	assert.equal(events.some((e) => e.type === "text"), false, "the card stands for the message");
	assert.equal(statuses(events).at(-1), "waiting");
	assert.equal(session.answer("L-ask-9", { "Which colour?": "Blue" }), false);
	assert.equal(session.answer("L-ask-2", {}), false, "no answer, nothing sent");
	assert.equal(session.answer("L-ask-2", { "Which colour?": "Blue" }), true);
	assert.equal(session.answer("L-ask-2", { "Which colour?": "Red" }), false, "answered once");
	await idle(2);
	assert.deepEqual(events.filter((e) => e.type === "text"), [{ type: "text", id: "msg-turn-2", text: `got=${JSON.stringify("The user answered your question in Lokkit:\n\nWhich colour?\nAnswer: Blue")}` }]);
	assert.deepEqual(notices(events), [], "Lokkit's own interrupt isn't a Stop (row 77)");
	// No idle between the asking turn and the answer's (row 75: only the answer turn's end is a reply).
	assert.deepEqual(statuses(events), ["starting", "idle", "working", "waiting", "working", "working", "idle"]);
	await session.close();
});

test("row 71: Stop while an async card waits reads stopped and withdraws it", async () => {
	const { events, session, idle, until } = run();
	await idle(1);
	session.send("asyncask");
	await until(() => statuses(events).at(-1) === "waiting", "waiting");
	await session.stop();
	await idle(2);
	assert.deepEqual(notices(events), ["Stopped."]);
	assert.equal(session.answer("L-ask-2", { "Which colour?": "Blue" }), false);
	assert.deepEqual(statuses(events), ["starting", "idle", "working", "waiting", "idle"]);
	await session.close();
});

test("L20: an async question outlives a turn that finishes by itself: still waiting, and the answer starts the next turn", async () => {
	const { events, session, idle, until } = run();
	const over = () => events.some((e) => e.type === "status" && e.turnEnded === true);
	await idle(1);
	session.send("asyncend");
	await until(over, "the turn's end");
	assert.deepEqual(events.find((e) => e.type === "question"), COLOUR_CARD);
	assert.deepEqual(events.filter((e) => e.type === "status").at(-1), { type: "status", status: "waiting", turnEnded: true });
	assert.equal(session.answer("L-ask-2", { "Which colour?": "Blue" }), true);
	assert.equal(session.answer("L-ask-2", { "Which colour?": "Red" }), false, "answered once");
	await idle(2);
	assert.deepEqual(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text), [`got=${JSON.stringify("The user answered your question in Lokkit:\n\nWhich colour?\nAnswer: Blue")}`]);
	assert.deepEqual(notices(events), []);
	assert.deepEqual(statuses(events), ["starting", "idle", "working", "waiting", "waiting", "working", "idle"], "never idle while the question is open");
	await session.close();
});

test("L20: a question its turn left open is withdrawn by Stop, by a new message, and by one that was held behind it", async () => {
	const { events, session, idle, until } = run();
	const overs = () => events.filter((e) => e.type === "status" && e.turnEnded === true).length;
	await idle(1);
	session.send("asyncend");
	await until(() => overs() === 1, "the first turn's end");
	await session.stop();
	assert.equal(statuses(events).at(-1), "idle");
	assert.deepEqual(notices(events), ["Stopped."]);
	assert.equal(session.answer("L-ask-2", { "Which colour?": "Blue" }), false, "stopped");

	const asked = () => events.filter((e) => e.type === "question").map((e) => (e as { id: string }).id);
	session.send("asyncend");
	await until(() => overs() === 2, "the second turn's end");
	session.send("hello");
	await idle(3);
	assert.equal(session.answer(asked()[1]!, { "Which colour?": "Blue" }), false, "the user wrote instead");

	session.send("asyncend");
	await until(() => asked().length === 3, "the third card");
	session.send("hello");
	await idle(4);
	assert.equal(overs(), 2, "a held message goes next");
	assert.equal(session.answer(asked()[2]!, { "Which colour?": "Blue" }), false);
	await session.close();
});

test("row 71: async questions that don't fit a card stay text, with no waiting", async () => {
	const { events, session, idle } = run();
	await idle(1);
	session.send("asyncwide");
	await idle(2);
	session.send("asyncnoopt");
	await idle(3);
	assert.equal(events.some((e) => e.type === "question"), false);
	assert.deepEqual(events.filter((e) => e.type === "text").map((e) => e.id), ["ask-turn-1", "ask-turn-2"]);
	assert.equal(statuses(events).includes("waiting"), false);
	await session.close();
});

test("row 71: a streamed async message keeps its text, with the card after it", async () => {
	const { events, session, idle, until } = run();
	await idle(1);
	session.send("asyncdelta");
	await until(() => events.some((e) => e.type === "question"), "the card");
	assert.deepEqual(without(events, "status", "user", "conversation"), [
		{ type: "delta", id: "ask-turn-1", text: "Which" },
		{ type: "text", id: "ask-turn-1", text: "Which colour?\n- Red\n- Blue\n\n- Which colour? (Red, Blue)" },
		COLOUR_CARD,
	]);
	await session.stop();
	await idle(2);
	await session.close();
});

test("row 71: asyncCard takes only Codex's async shape, whole, and no secret", () => {
	const ask = (questions: unknown, extra = {}) => asyncCard({ type: "agentMessage", id: "m", delivery: "async", questions, ...extra }, "x");
	assert.deepEqual(ask([{ title: "Pick", options: ["a"] }]), { type: "question", id: "x", questions: [{ question: "Pick", header: "", multiSelect: false, options: [{ label: "a", description: "" }] }] });
	assert.equal(ask([{ title: "Pick", options: ["a"] }], { delivery: "sync" }), null);
	assert.equal(ask([{ title: "Pick", options: ["a"], isSecret: true }]), null);
	assert.equal(ask([{ title: "", options: ["a"] }]), null);
	assert.equal(ask([{ title: "Pick", options: [] }]), null);
	assert.equal(ask([{ title: "Pick", options: [1] }]), null);
	assert.equal(ask(Array.from({ length: 5 }, () => ({ title: "Pick", options: ["a"] }))), null);
	assert.equal(ask([]), null);
	assert.equal(asyncCard({ type: "reasoning", delivery: "async", questions: [{ title: "Pick", options: ["a"] }] }, "x"), null);
});

test("stop interrupts the turn, which reads as stopped", async () => {
	const { events, session, idle, until } = run();
	await idle(1);
	session.send("long");
	await until(() => statuses(events).at(-1) === "working", "working");
	await new Promise((r) => setTimeout(r, 50));
	await session.stop();
	await idle(2);
	assert.deepEqual(events.filter((e) => e.type === "notice").map((e) => (e as { text: string }).text), ["Stopped."]);
	await session.close();
});

test("MF-M7-2: instructions sent with a message become the plan collaboration mode, on that turn only", async () => {
	const { events, session, idle } = run();
	await idle(1);
	session.send("mode", "PLAN-PROMPT");
	await idle(2);
	session.send("mode");
	await idle(3);
	const texts = events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text);
	assert.deepEqual(texts, [
		`mode=${JSON.stringify({ mode: "plan", settings: { model: "gpt-test", reasoning_effort: "medium", developer_instructions: "PLAN-PROMPT" } })}`,
		"mode=null",
	]);
	await session.close();
});

test("MF-M7-1: stop ends the command the turn started, spares what the thread started, and closes its row as failed", async (t) => {
	const alive = (pid: number) => {
		try {
			process.kill(pid, 0);
			return true;
		} catch {
			return false;
		}
	};
	const pids = join(dir, "stop-pids");
	rmSync(pids, { recursive: true, force: true });
	mkdirSync(pids);
	const { events, session, idle, until } = run({}, { processes: { below: (pid) => commandsBelow(pid), end: (list) => endProcesses(list, 200) } }, [pids]);
	t.after(async () => {
		for (const name of ["command.pid", "relay.pid"]) {
			try {
				process.kill(Number(readFileSync(join(pids, name), "utf8")), "SIGKILL");
			} catch {
				// not started, or gone
			}
		}
		await session.close();
	});
	await idle(1);
	session.send("command");
	await until(() => events.some((e) => e.type === "tool" && e.state === "running"), "the command's row");
	const command = Number(readFileSync(join(pids, "command.pid"), "utf8"));
	const relay = Number(readFileSync(join(pids, "relay.pid"), "utf8"));
	assert.equal(alive(command), true);
	await session.stop();
	await idle(2);
	await until(() => !alive(command), "the command to end");
	assert.equal(alive(relay), true, "the thread's own process is spared");
	const row = events.filter((e) => e.type === "tool" && e.id === "cmd-long").at(-1) as { state: string };
	assert.equal(row.state, "failed");
	assert.deepEqual(events.filter((e) => e.type === "notice").map((e) => (e as { text: string }).text), ["Stopped."]);
});

test("invariant 10: a line that isn't JSON, a line over 1 MiB, another thread's item and malformed messages are dropped", async () => {
	const { events, session, idle } = run();
	await idle(1);
	session.send("garbage");
	await idle(2);
	assert.deepEqual(without(events, "status", "user", "conversation"), [{ type: "text", id: "msg-turn-1", text: "after garbage" }]);
	await session.close();
});

test("resume reopens the thread and history returns its earlier turns", async () => {
	const { events, session, idle } = run({ form: "resume", conversation: THREAD });
	await idle(1);
	assert.deepEqual(events.find((e) => e.type === "conversation"), { type: "conversation", id: THREAD });
	assert.deepEqual(await session.history(), [
		{ type: "user", id: "u0", text: "Earlier question" },
		{ type: "text", id: "m0", text: "Earlier answer" },
		{ type: "tool", id: "c0", name: "Shell", summary: "pwd", state: "ok", detail: "/p" },
	]);
	await session.close();
});

test("the process exiting mid-turn ends the session with an error", async () => {
	const { events, session, idle } = run();
	await idle(1);
	session.send("die");
	await session.exited;
	assert.deepEqual(events.at(-1), { type: "status", status: "error", error: "Codex stopped (exit code 3)." });
	session.send("ignored");
	assert.equal(events.filter((e) => e.type === "user").length, 1);
});

test("Codex's asynchronous questions show as text", () => {
	assert.deepEqual(itemEvents({ type: "agentMessage", id: "m", text: "Before I start:", questions: [{ title: "Which file?", options: ["a.ts", "b.ts"] }, { title: "Why?" }] }, true), [
		{ type: "text", id: "m", text: "Before I start:\n\n- Which file? (a.ts, b.ts)\n- Why?" },
	]);
	assert.deepEqual(itemEvents({ type: "reasoning", id: "r" }, true), []);
	assert.deepEqual(itemEvents({ type: "userMessage", id: "u", content: [] }, true), []);
});

test("M8b: Codex reports model/list (hidden ones left out, labels cleaned), and its choice goes on thread/start and every turn/start", async () => {
	const { events, session, until, idle } = run({ model: "gpt-a", effort: "ultra" }, {}, ["", "models"]);
	await idle(1);
	assert.deepEqual(events.filter((e) => e.type === "models"), [{ type: "models", models: [{ id: "gpt-a", label: "GPT A", efforts: ["low", "ultra"] }, { id: "gpt-b", label: "GPT B", efforts: ["medium"] }], model: "gpt-a", effort: "ultra" }]);
	const turn = async (n: number) => {
		session.send("turnparams");
		await until(() => events.some((e) => e.type === "text" && e.id === `msg-turn-${n}`), `turn ${n}`);
		return JSON.parse((events.find((e) => e.type === "text" && e.id === `msg-turn-${n}`) as { text: string }).text.slice(5));
	};
	assert.deepEqual(await turn(1), { model: "gpt-a", effort: "ultra", plan: null });
	await session.setModel("gpt-b", "medium");
	assert.deepEqual(events.filter((e) => e.type === "models").at(-1), { type: "models", models: [{ id: "gpt-a", label: "GPT A", efforts: ["low", "ultra"] }, { id: "gpt-b", label: "GPT B", efforts: ["medium"] }], model: "gpt-b", effort: "medium" });
	await idle(2);
	assert.deepEqual(await turn(2), { model: "gpt-b", effort: "medium", plan: null });
	// The Plan turn names the same model and effort.
	session.send("turnparams", "PLAN INSTRUCTIONS");
	await until(() => events.some((e) => e.type === "text" && e.id === "msg-turn-3"), "turn 3");
	const plan = JSON.parse((events.find((e) => e.type === "text" && e.id === "msg-turn-3") as { text: string }).text.slice(5));
	assert.deepEqual(plan, { model: "gpt-b", effort: "medium", plan: { model: "gpt-b", reasoning_effort: "medium", developer_instructions: "PLAN INSTRUCTIONS" } });
	await session.close();
});

test("M8b: with no choice, Codex's turns carry no model or effort, and an app-server without model/list reports no list", async () => {
	const { events, session, until, idle } = run();
	await idle(1);
	assert.ok(!events.some((e) => e.type === "models"));
	session.send("turnparams");
	await until(() => events.some((e) => e.type === "text"), "the turn");
	assert.deepEqual(JSON.parse((events.find((e) => e.type === "text") as { text: string }).text.slice(5)), { model: null, effort: null, plan: null });
	await session.close();
});

test("M8b: a handoff goes before the first message the agent gets, once; the user row shows the user's text", async () => {
	const { events, session, until, idle } = run({ handoff: "RECORD" });
	await idle(1);
	const got = async (n: number, text: string) => {
		session.send(text);
		await until(() => events.some((e) => e.type === "text" && e.id === `msg-turn-${n}`), `turn ${n}`);
		return JSON.parse((events.find((e) => e.type === "text" && e.id === `msg-turn-${n}`) as { text: string }).text.slice(4));
	};
	assert.equal(await got(1, "echo:one"), "RECORD\n\necho:one");
	await idle(2);
	assert.equal(await got(2, "echo:two"), "echo:two");
	assert.deepEqual(events.filter((e) => e.type === "user").map((e) => (e as { text: string }).text), ["echo:one", "echo:two"]);
	await session.close();
});

test("M11a T4: Codex gets attachments as the note's paths in one text item, never an image; the user row carries them", async () => {
	const { events, session, until, idle } = run({ handoff: "RECORD" });
	await idle(1);
	const extras = {
		attachments: [{ kind: "image" as const, path: "/a/shot.png" }, { kind: "folder" as const, path: "/a/src" }],
		note: "Attached by the user in Lokkit:\n- image: /a/shot.png (not included: open the file to see it)\n- folder: /a/src",
		// Even if a caller passed images, Codex's input is text.
		images: [{ type: "image/png" as const, data: "QUJD" }],
	};
	const got = async (n: number, text: string, more?: typeof extras) => {
		session.send(text, undefined, more);
		await until(() => events.some((e) => e.type === "text" && e.id === `msg-turn-${n}`), `turn ${n}`);
		return JSON.parse((events.find((e) => e.type === "text" && e.id === `msg-turn-${n}`) as { text: string }).text.slice(4));
	};
	assert.equal(await got(1, "echo:one", extras), `RECORD\n\necho:one\n\n${extras.note}`);
	await idle(2);
	assert.equal(await got(2, "echo:two"), "echo:two");
	await idle(3);
	assert.deepEqual(await got(3, "shape:", extras), ["text+type:text"]);
	const users = events.filter((e) => e.type === "user") as { id: string }[];
	assert.deepEqual(users, [
		{ type: "user", id: users[0]!.id, text: "echo:one", attachments: extras.attachments },
		{ type: "user", id: users[1]!.id, text: "echo:two" },
		{ type: "user", id: users[2]!.id, text: "shape:", attachments: extras.attachments },
	]);
	await session.close();
});

test("M11b T4: a message's prompt goes to Codex in place of its text, after the handoff and before the note; the row keeps the readable text", async () => {
	const { events, session, until, idle } = run({ handoff: "RECORD" });
	await idle(1);
	const extras = { attachments: [{ kind: "folder" as const, path: "/a/src" }], note: "Attached by the user in Lokkit:\n- folder: /a/src", images: [], prompt: "echo:PROMPT" };
	session.send("Use /review", undefined, extras);
	await until(() => events.some((e) => e.type === "text" && e.id === "msg-turn-1"), "turn 1");
	assert.equal(JSON.parse((events.find((e) => e.type === "text" && e.id === "msg-turn-1") as { text: string }).text.slice(4)), `RECORD\n\necho:PROMPT\n\n${extras.note}`);
	const users = events.filter((e) => e.type === "user") as { id: string; text: string }[];
	assert.deepEqual(users.map((u) => u.text), ["Use /review"]);
	await session.close();
});

// --- M11c: native commands ------------------------------------------------------------------------

const UA = "ua=codex_cli_rs/0.179.0 (Mac OS 26.6.0; arm64) lokkit (lokkit; 0.0.0)";
const commandRows = (events: ChatEvent[]) => events.filter((e) => e.type === "command");

test("M11c T3: Codex lists its verified commands by version and mode: none before 0.179.0, none unreadable, no review in a worker", async () => {
	for (const [ua, mode, expected] of [
		[UA, "home", ["codex.compact", "codex.review"]],
		[UA, "plan", ["codex.compact"]],
		[UA, "build", ["codex.compact"]],
		["ua=codex_cli_rs/0.180.2 (x)", "home", ["codex.compact", "codex.review"]],
		["ua=codex_cli_rs/0.178.9 (x)", "home", []],
		["ua=fake", "home", []],
	] as const) {
		const { session, idle } = run({ mode }, {}, ["", ua]);
		await idle(1);
		assert.deepEqual(await session.commands(), expected, `${ua} in ${mode}`);
		await session.close();
		assert.deepEqual(await session.commands(), [], "an ended session lists none");
	}
});

test("M11c T3: /compact is thread/compact/start, once: no message, its row runs then reads done, the handoff waits, and the next message is a normal turn", async () => {
	const { events, session, idle, until } = run({ handoff: "HANDOFF" }, {}, ["", UA]);
	await idle(1);
	assert.deepEqual(await session.runCommand("codex.compact", {}), { ok: true });
	await until(() => commandRows(events).some((e) => e.state === "done"), "the compaction's end");
	assert.deepEqual(commandRows(events), [{ type: "command", id: "L-command-1", name: "compact", state: "running" }, { type: "command", id: "L-command-1", name: "compact", state: "done" }]);
	assert.ok(!events.some((e) => e.type === "user" || e.type === "text"), "no message went and no reply came");
	await idle(2);
	session.send("echo:after");
	await until(() => events.some((e) => e.type === "text" && e.text.includes("echo:after")), "the next turn");
	const reply = events.find((e) => e.type === "text" && e.text.includes("echo:after")) as { text: string };
	assert.ok(reply.text.includes("HANDOFF"), "the handoff went with the first message, not with the command");
	assert.deepEqual(statuses(events), ["starting", "idle", "working", "idle", "working", "idle"]);
	await session.close();
});

test("M11c T3: /review is review/start on uncommitted changes, read-only; its reply is agent text and its row reads done", async () => {
	const { events, session, idle, until } = run({}, {}, ["", UA]);
	await idle(1);
	assert.deepEqual(await session.runCommand("codex.review", {}), { ok: true });
	await until(() => commandRows(events).some((e) => e.state === "done"), "the review's end");
	const reply = events.find((e) => e.type === "text") as { text: string };
	assert.equal(reply.text, `review=${JSON.stringify({ threadId: THREAD, target: { type: "uncommittedChanges" } })}`);
	await session.close();
});

test("M11c T3: Stop during a review interrupts the turn turn/started named (not review/start's id) and the row reads stopped", async () => {
	const { events, session, idle, until } = run({}, {}, ["", UA, "slowreview"]);
	await idle(1);
	assert.deepEqual(await session.runCommand("codex.review", {}), { ok: true });
	await until(() => commandRows(events).some((e) => e.state === "running"), "the running row");
	await new Promise((r) => setTimeout(r, 50));
	await session.stop();
	await until(() => commandRows(events).some((e) => e.state === "stopped"), "the stopped row");
	assert.ok(!events.some((e) => e.type === "notice"), "the row says stopped; no notice repeats it");
	await idle(2);
	await session.close();
});

test("M11c T3: a run that outlasts the limit is stopped and fails with Lokkit's reason; no retry", async () => {
	const { events, session, idle, until } = run({}, { commandTimeoutMs: 100 }, ["", UA, "slowreview"]);
	await idle(1);
	assert.deepEqual(await session.runCommand("codex.review", {}), { ok: true });
	await until(() => commandRows(events).some((e) => e.state === "failed"), "the failed row");
	assert.deepEqual(commandRows(events).at(-1), { type: "command", id: "L-command-1", name: "review", state: "failed", error: "/review didn't finish within 0 minutes, so Lokkit stopped it." });
	assert.equal(commandRows(events).filter((e) => e.state === "running").length, 1, "run once");
	await session.close();
});

test("M11c T3: a failed review turn fails the row with Codex's reason, and a refused request runs nothing and keeps the session usable", async () => {
	{
		const { events, session, idle, until } = run({}, {}, ["", UA, "failreview"]);
		await idle(1);
		assert.deepEqual(await session.runCommand("codex.review", {}), { ok: true });
		await until(() => commandRows(events).some((e) => e.state === "failed"), "the failed row");
		assert.equal((commandRows(events).at(-1) as { error?: string }).error, "review broke");
		await session.close();
	}
	{
		const { events, session, idle, until } = run({}, {}, ["", UA, "refuse"]);
		await idle(1);
		const refused = await session.runCommand("codex.compact", {});
		assert.equal(refused.ok, false);
		assert.match((refused as { error: string }).error, /^Codex refused \/compact: compact refused\. Nothing ran\.$/);
		assert.deepEqual(commandRows(events), [], "no row for a run Codex didn't take");
		await idle(2);
		session.send("echo:still here");
		await until(() => events.some((e) => e.type === "text" && e.text.includes("still here")), "a normal turn after");
		await session.close();
	}
});

test("M11c T3: Codex refuses a run while working, an id it doesn't map, an argument, and after the end; nothing runs", async () => {
	const { events, session, idle, until } = run({}, {}, ["", UA]);
	await idle(1);
	session.send("long");
	await until(() => statuses(events).at(-1) === "working", "the turn");
	assert.deepEqual(await session.runCommand("codex.compact", {}), { ok: false, error: "Commands run when Codex is idle. Nothing ran." });
	// Stop needs the turn's id, which turn/started brings.
	await new Promise((r) => setTimeout(r, 100));
	await session.stop();
	await idle(2);
	for (const id of ["claude.context", "codex.init", "compact", ""]) assert.deepEqual(await session.runCommand(id, {}), { ok: false, error: "Codex can't run that command here. Nothing ran." }, id);
	assert.deepEqual(await session.runCommand("codex.compact", { instructions: "x" }), { ok: false, error: "/compact doesn't take that argument. Nothing ran." });
	assert.deepEqual(commandRows(events), []);
	await session.close();
	assert.deepEqual(await session.runCommand("codex.compact", {}), { ok: false, error: "The session has ended. Nothing ran." });
});

test("M11c T3: the session ending mid-command fails its row; typed slash text stays a normal turn's text", async () => {
	{
		const { events, session, idle, until } = run({}, {}, ["", UA, "slowreview"]);
		await idle(1);
		await session.runCommand("codex.review", {});
		await until(() => commandRows(events).some((e) => e.state === "running"), "the running row");
		await session.close();
		assert.deepEqual(commandRows(events).at(-1), { type: "command", id: "L-command-1", name: "review", state: "failed", error: "The session ended before the command finished." });
	}
	{
		const { events, session, idle, until } = run({}, {}, ["", UA]);
		await idle(1);
		session.send("/compact");
		await until(() => events.some((e) => e.type === "text"), "the reply");
		assert.deepEqual(without(events, "status", "conversation"), [{ type: "user", id: "L-user-1", text: "/compact" }, { type: "text", id: "msg-turn-1", text: 'text="/compact"' }]);
		assert.deepEqual(commandRows(events), []);
		await session.close();
	}
});

test("M11c T8: Codex answering /compact and finishing its turn in one read still shows running, then done, once each; the next message is a normal turn", async () => {
	const { events, session, idle, until } = run({}, {}, ["", UA, "onechunk"]);
	await idle(1);
	assert.deepEqual(await session.runCommand("codex.compact", {}), { ok: true });
	await until(() => commandRows(events).some((e) => e.state === "done"), "the compaction's end");
	await new Promise((r) => setTimeout(r, 50));
	assert.deepEqual(commandRows(events), [{ type: "command", id: "L-command-1", name: "compact", state: "running" }, { type: "command", id: "L-command-1", name: "compact", state: "done" }]);
	await idle(2);
	session.send("echo:after");
	await until(() => events.some((e) => e.type === "text" && e.text.includes("echo:after")), "the next turn");
	assert.equal(commandRows(events).length, 2, "no late running row");
	await session.close();
});

test("M11c T9: a Stop that lands before turn/started interrupts the review once the turn has an id; the row reads stopped", async () => {
	const { events, session, idle, until } = run({}, {}, ["", UA, "slowreview", "latestart"]);
	await idle(1);
	assert.deepEqual(await session.runCommand("codex.review", {}), { ok: true });
	await session.stop();
	await until(() => commandRows(events).some((e) => e.state === "stopped"), "the stopped row");
	await idle(2);
	await session.close();
});

test("M11c review: the time limit ends what the command started, and Stop still works when its turn doesn't end", async () => {
	const ended: number[][] = [];
	let asked = 0;
	const processes = { below: async () => (asked++ === 0 ? [11] : [11, 22]), end: (list: number[]) => void ended.push(list) };
	// "deaf": the first interrupt, the limit's, doesn't end the turn.
	const { events, session, idle, until } = run({}, { commandTimeoutMs: 100, processes }, ["", UA, "slowreview", "deaf"]);
	await idle(1);
	assert.deepEqual(await session.runCommand("codex.review", {}), { ok: true });
	await until(() => ended.length === 1, "the limit's cleanup");
	assert.deepEqual(ended[0], [22], "what was there before the command is spared");
	assert.ok(!commandRows(events).some((e) => e.state === "failed"), "the turn is still running");
	await session.stop();
	await until(() => commandRows(events).some((e) => e.state === "failed"), "the failed row");
	assert.match(String((commandRows(events).at(-1) as { error?: string }).error), /didn't finish within/);
	await idle(2);
	await session.close();
});

test("L19: Codex reports each question's end by its id; a message is the reply only to a question open when it was sent, and Lokkit's own never is", async () => {
	const { events, session, idle, until } = run();
	const overs = () => events.filter((e) => e.type === "status" && e.turnEnded === true).length;
	const asked = () => events.filter((e) => e.type === "question").map((e) => (e as { id: string }).id);
	const ends = () => events.filter((e) => e.type === "settled").map((e) => { const { type: _, id, ...rest } = e as Extract<ChatEvent, { type: "settled" }>; return [asked().indexOf(id), rest]; });
	await idle(1);
	session.send("asyncend");
	await until(() => overs() === 1, "a question its turn left open");
	session.send("Use the blue one.");
	await idle(2);
	assert.deepEqual(ends(), [[0, { how: "chat" }]]);
	assert.ok(events.findIndex((e) => e.type === "settled") < events.findIndex((e) => e.type === "user" && e.text === "Use the blue one."), "L35: the question ends before the message shows, so it never reads as waiting");

	// Sent while the question was open, and next to go: the reply. Sent before it was asked: not.
	session.send("asyncend");
	await until(() => asked().length === 2, "the second card");
	session.send("The red one.");
	await idle(3);
	assert.deepEqual(ends().at(-1), [1, { how: "chat" }]);
	session.send("asyncend");
	session.send("Something unrelated.");
	await idle(4);
	assert.deepEqual(ends().at(-1), [2, { how: "withdrawn" }]);

	session.send("asyncend");
	await until(() => overs() === 2, "the fourth question");
	session.send("The plan changed.", undefined, { attachments: [], images: [], note: "", fixed: true });
	await idle(5);
	assert.deepEqual(ends().at(-1), [3, { how: "withdrawn" }], "Lokkit's own message");

	session.send("asyncend");
	await until(() => overs() === 3, "the fifth question");
	await session.stop();
	assert.deepEqual(ends().at(-1), [4, { how: "stopped" }]);
	session.send("asyncask");
	await until(() => asked().length === 6, "the sixth question");
	assert.equal(session.answer(asked()[5]!, { "Which colour?": "Blue" }), true);
	assert.deepEqual(ends().at(-1), [5, { how: "answered", answers: { "Which colour?": "Blue" } }]);
	await until(() => events.some((e) => e.type === "text" && e.text.includes("Answer: Blue")), "the answer's turn");
	session.send("ask");
	await until(() => asked().length === 7, "a blocking question");
	await session.close();
	assert.deepEqual(ends().at(-1), [6, { how: "withdrawn" }], "the session ended");
	assert.equal(ends().length, 7, "each once");
});

// --- Usage: a short app-server of its own, with no thread ---

const FIVE = { usedPercent: 5, windowDurationMins: 300, resetsAt: 1_798_310_505 };
const WEEK = { usedPercent: 81.6, windowDurationMins: 10_080, resetsAt: 1_798_855_937 };
const bucket = (extra: object) => ({ limitId: "codex", limitName: null, primary: null, secondary: null, credits: { balance: "12.5" }, planType: "pro", ...extra });
const RATE_ANSWER = {
	accountId: "acct-123", rateLimitResetCredits: { availableCount: 2 }, rateLimits: bucket({ primary: FIVE, secondary: WEEK }),
	rateLimitsByLimitId: { spark: bucket({ limitId: "spark", limitName: "GPT\nSpark", primary: WEEK }), codex: bucket({ primary: WEEK, secondary: FIVE }), extra: bucket({ limitId: "extra", secondary: FIVE }) },
};

// Says nothing before initialize, asks Lokkit something first, and writes down every line it's sent.
const USAGE_SERVER = String.raw`
const fs = require("node:fs");
const [, , log, reply] = process.argv;
const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");
process.stderr.write("someone@example.com\n");
let ready = false;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
	fs.appendFileSync(log, line + "\n");
	const m = JSON.parse(line);
	if (m.method === "initialize") return out({ id: m.id, result: { userAgent: "fake" } });
	if (m.method === "initialized") { ready = true; process.stdout.write("not json\n"); out({ method: "remoteControl/status/changed", params: {} }); return out({ id: 2, method: "account/chatgptAuthTokens/refresh", params: {} }); }
	if (m.method !== "account/rateLimits/read" || !ready || reply === "hang") return;
	if (reply === "exit") process.exit(3);
	out({ id: m.id, ...JSON.parse(reply) });
});
`;
let usageRuns = 0;
function usageRun(reply: unknown, deps: { timeoutMs?: number; signal?: AbortSignal } = {}) {
	const file = join(dir, "usage-server.cjs");
	writeFileSync(file, USAGE_SERVER);
	const log = join(dir, `usage-${++usageRuns}.log`);
	const seen = { spawned: [] as string[], child: undefined as ChildProcessWithoutNullStreams | undefined };
	const result = readCodexUsage({ bin: "/usr/local/bin/codex", cwd: dir, dataDir: DATA, env: { PATH: "/usr/bin" } }, {
		...deps,
		spawn: (command, args, options) => {
			seen.spawned = [command, ...args];
			return (seen.child = spawn(process.execPath, [file, log, typeof reply === "string" ? reply : JSON.stringify(reply)], options));
		},
	});
	// macOS answers EPERM for a group whose last process has died and isn't collected yet.
	const gone = () => assert.throws(() => process.kill(-seen.child!.pid!, 0), /ESRCH|EPERM/, "the read's process group has ended");
	return { seen, result, gone, sent: () => readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) };
}

test("usage: Codex's limits are named by their length, the codex bucket first; nothing of the account comes back, no thread opens and the process ends", async () => {
	const { seen, result, gone, sent } = usageRun({ result: RATE_ANSWER });
	const answer = await result;
	gone();
	assert.ok(answer.ok);
	const [five, week] = [new Date(FIVE.resetsAt * 1000).toISOString(), new Date(WEEK.resetsAt * 1000).toISOString()];
	assert.deepEqual(answer.limits, [
		{ window: "weekly", label: "Weekly", left: 18, resetsAt: week },
		{ window: "5h", label: "5 hours", left: 95, resetsAt: five },
		{ window: "weekly", label: "Weekly · GPT Spark", scoped: true, left: 18, resetsAt: week },
		{ window: "5h", label: "5 hours · extra", scoped: true, left: 95, resetsAt: five },
	]);
	assert.doesNotMatch(JSON.stringify(answer), /acct|pro|12\.5|credit|example/i, "invariant 6");
	assert.deepEqual(seen.spawned, [SANDBOX_EXEC, "-p", sandboxProfile([DATA]), "/usr/local/bin/codex", "app-server", ...CODEX_DISABLED_FEATURES.flatMap((f) => ["--disable", f])], "invariant 2");
	const messages = sent();
	assert.deepEqual(messages.map((m) => m.method ?? "answer").slice(0, 3), ["initialize", "initialized", "account/rateLimits/read"]);
	assert.ok(!messages.some((m) => /thread|turn/.test(m.method ?? "")));
	for (const m of messages.slice(3)) assert.equal(m.error.code, -32601, "a request of Codex's gets an error");
});

// ── Browser sign-ins (settings README §9), against a fake app-server. No browser opens. ──

const SIGN_IN_SERVER = String.raw`
const fs = require("node:fs"), rl = require("node:readline").createInterface({ input: process.stdin });
const [log, raw] = process.argv.slice(2), plan = JSON.parse(raw);
if (process.argv.includes("logout")) process.exit(plan.logout ?? 0);
const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");
let looks = 0;
rl.on("line", (line) => {
	fs.appendFileSync(log, line + "\n");
	const m = JSON.parse(line);
	if (m.method === "initialize") out({ id: m.id, result: {} });
	if (m.method === "thread/start") out({ id: m.id, result: { thread: { id: "t1" } } });
	if (m.method === "mcpServerStatus/list") out({ id: m.id, result: { data: [{ name: "other", authStatus: "oAuth" }, { name: "notes", ...plan.looks[Math.min(looks++, plan.looks.length - 1)] }] } });
	if (m.method === "mcpServer/oauth/login") {
		if (plan.refuse) return out({ id: m.id, error: { code: -1, message: plan.refuse } });
		out({ id: m.id, result: { authorizationUrl: "https://auth.example/a", loginId: "l" } });
		if (plan.stop) return process.exit(3);
		out({ method: "mcpServer/oauthLogin/completed", params: { name: "other", success: true } });
		if (plan.completed) out({ method: "mcpServer/oauthLogin/completed", params: { name: "notes", threadId: "t1", ...plan.completed } });
	}
});
`;
let signIns = 0;
function signInRun(plan: object, input: Partial<Parameters<typeof codexSignIn>[0]> = {}) {
	const file = join(dir, "sign-in-server.cjs");
	writeFileSync(file, SIGN_IN_SERVER);
	const log = join(dir, `sign-in-${++signIns}.log`);
	const spawned: string[][] = [];
	const children: ChildProcess[] = [];
	const agent = codexSignIn({ bin: "/usr/local/bin/codex", cwd: dir, dataDir: DATA, env: { PATH: "/usr/bin" }, name: "notes", url: "https://mcp.example/mcp", codexServers: ["mine"], ...input }, {
		everyMs: 2,
		spawn: (command, args, options) => {
			spawned.push([command, ...args]);
			const child = spawn(process.execPath, [file, log, JSON.stringify(plan), ...args.slice(3)], options);
			children.push(child);
			return child;
		},
	});
	const ended = async () => {
		await agent.end();
		for (const child of children) assert.throws(() => process.kill(-child.pid!, 0), /ESRCH|EPERM/, "its process group has ended");
	};
	return { agent, spawned, ended, sent: () => readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) };
}

test("sign-in, Codex: needed, started, finished when Codex says so, in a thread that is never saved with every other server off", async () => {
	const { agent, spawned, sent, ended } = signInRun({ looks: [{ authStatus: "notLoggedIn", runtimeStatus: "starting" }, { authStatus: "notLoggedIn", runtimeStatus: "authenticationRequired" }], completed: { success: true } });
	assert.equal(await agent.state(), "needed");
	const { address, done } = await agent.start();
	assert.equal(address, "https://auth.example/a");
	await done;
	await ended();
	const messages = sent();
	const thread = messages.find((m) => m.method === "thread/start").params;
	assert.equal(thread.ephemeral, true);
	const session = codexLaunch({ mode: "home", form: "start", cwd: dir, bin: "/usr/local/bin/codex", prompt: "Discuss.", env: {}, session: THREAD, mcp: { command: "/x", args: [], env: {} }, dataDir: DATA, codexServers: ["mine"], addedServers: [{ name: "notes", url: "https://mcp.example/mcp" }] }).params.config as { mcp_servers: Record<string, unknown> };
	assert.deepEqual(thread.config.mcp_servers, { mine: { enabled: false }, notes: session.mcp_servers.notes }, "as a session gets it");
	assert.deepEqual(messages.find((m) => m.method === "mcpServer/oauth/login").params, { name: "notes", threadId: "t1" });
	assert.ok(!messages.some((m) => /turn/.test(m.method ?? "")));
	assert.deepEqual(spawned.map((line) => line.slice(0, 5)), [[SANDBOX_EXEC, "-p", sandboxProfile([DATA]), "/usr/local/bin/codex", "app-server"]], "invariant 2, and one process");
});

test("sign-in, Codex: its states; one that ran out is needed again; a refusal, a failure and a process that stops fail with its words", async () => {
	for (const [look, state] of [[{ authStatus: "oAuth", runtimeStatus: "connected" }, "signedIn"], [{ authStatus: "oAuth", runtimeStatus: "authenticationRequired" }, "needed"], [{ authStatus: "unsupported" }, "none"], [{ authStatus: "bearerToken" }, "none"], [{ authStatus: "notLoggedIn" }, "needed"]] as const) {
		const { agent, ended } = signInRun({ looks: [look] });
		assert.equal(await agent.state(), state);
		await ended();
	}
	const looks = [{ authStatus: "notLoggedIn" }];
	const already = signInRun({ looks: [{ authStatus: "oAuth" }] });
	assert.equal((await already.agent.start()).address, undefined);
	await already.ended();
	const unknown = signInRun({ looks: [{ authStatus: "unknown" }] });
	await assert.rejects(unknown.agent.state(), /couldn't check/);
	await unknown.ended();
	const refused = signInRun({ looks, refuse: "Registration failed: HTTP 403 Forbidden" });
	await assert.rejects(refused.agent.start(), /HTTP 403/);
	await refused.ended();
	for (const [plan, words] of [[{ completed: { success: false, error: "Access denied" } }, /Access denied/], [{ stop: true }, /Codex stopped/]] as const) {
		const run = signInRun({ looks, ...plan });
		const { done } = await run.agent.start();
		await assert.rejects(done, words);
		await run.ended();
	}
});

test("sign-in, Codex: a sign-out is its own command, with the address; a server of its own list keeps its definition; the same name twice is refused", async () => {
	const { agent, spawned, ended } = signInRun({ looks: [] });
	await agent.out();
	assert.deepEqual(spawned, [[SANDBOX_EXEC, "-p", sandboxProfile([DATA]), "/usr/local/bin/codex", "mcp", "logout", "notes", "-c", 'mcp_servers.notes.url="https://mcp.example/mcp"']]);
	await ended();
	const failing = signInRun({ looks: [], logout: 1 });
	await assert.rejects(failing.agent.out(), /ended with code 1/);
	await failing.ended();
	const own = signInRun({ looks: [{ authStatus: "notLoggedIn" }] }, { url: undefined, codexServers: ["mine", "notes"] });
	await own.agent.state();
	await own.ended();
	assert.deepEqual(own.sent().find((m) => m.method === "thread/start").params.config.mcp_servers, { mine: { enabled: false }, notes: { default_tools_approval_mode: "approve" } });
	await assert.rejects(signInRun({ looks: [] }, { codexServers: ["notes"] }).agent.state(), /also have an MCP server named notes/);
});

test("usage: Codex's other lengths, a single bucket, and an answer that isn't one", () => {
	const labels = (...minutes: unknown[]) => minutes.flatMap((m) => codexLimits({ rateLimits: { primary: { usedPercent: 1, windowDurationMins: m, resetsAt: null } }, rateLimitsByLimitId: null })!.map((l) => `${l.window} ${l.label}`));
	assert.deepEqual(labels(300, 10_080, 43_200, 1440, 60, 720, 90, null, -1), ["5h 5 hours", "weekly Weekly", "other 30 days", "other 1 day", "other 1 hour", "other 12 hours", "other 90 minutes", "other Limit", "other Limit"]);
	assert.deepEqual(codexLimits({ rateLimits: bucket({}) }), []);
	for (const bad of [null, undefined, "text", [], {}, { rateLimits: null }, { rateLimits: 3 }]) assert.equal(codexLimits(bad), null);
});

test("usage: Codex on an API key has no limits; an error, a malformed answer, an early exit, the time limit and an abort fail in Lokkit's words, and end the process", async () => {
	const error = (message: string) => ({ error: { code: -32600, message } });
	const none = usageRun(error("chatgpt authentication required to read rate limits"));
	const answer = await none.result;
	assert.deepEqual(answer.ok && answer.limits, []);
	none.gone();
	const failed = { ok: false, error: "Lokkit couldn't read Codex's limits." };
	const abort = new AbortController();
	const runs = {
		signedOut: usageRun(error("codex account authentication required to read rate limits")),
		error: usageRun(error("someone@example.com: 401")),
		malformed: usageRun({ result: { rateLimits: "none" } }),
		exits: usageRun("exit"),
		timeout: usageRun("hang", { timeoutMs: 300 }),
		abort: usageRun("hang", { signal: abort.signal }),
	};
	abort.abort();
	for (const [name, { result, gone }] of Object.entries(runs)) {
		assert.deepEqual(await result, failed, name);
		gone();
	}
	const missing = await readCodexUsage({ bin: "/x/codex", cwd: dir, dataDir: DATA, env: {} }, { spawn: (_c, _a, options) => spawn("/nowhere/codex", [], options) });
	assert.deepEqual(missing, failed, "a program that can't start");
});

test("told: each turn's end is signaled once, before a message that waited starts the next and before idle; a Stop's too, and none for a process that ends", async () => {
	const seen: string[] = [];
	const { events, session, until, idle } = run({}, { onTurnEnd: () => seen.push(`end after ${statuses(events).join(" ")}`) });
	await idle(1);
	session.send("hello");
	session.send("hello");
	await idle(2);
	assert.deepEqual(seen, ["end after starting idle working", "end after starting idle working working"]);
	session.send("long");
	await until(() => statuses(events).at(-1) === "working", "working");
	await new Promise((r) => setTimeout(r, 50));
	await session.stop();
	await idle(3);
	assert.equal(seen.length, 3);
	session.send("die");
	await session.exited;
	assert.equal(seen.length, 3);
});

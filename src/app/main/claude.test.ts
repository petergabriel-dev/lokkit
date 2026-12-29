import { strict as assert } from "node:assert";
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { getSessionMessages, query } from "@anthropic-ai/claude-agent-sdk";
import { CantSignIn } from "./signins.ts";
import { claudeLimits, claudeSignIn, readClaudeUsage, readConnectors, startClaude, summarize } from "./claude.ts";
import { claudeOptions, SANDBOX_EXEC, sandboxProfile, type AgentInput, type ChatEvent } from "./policy.ts";

// The Claude driver against a fake `query`: no test starts `claude`.
const CONVERSATION = "123e4567-e89b-42d3-a456-426614174000";
const DATA = "/Users/someone/Library/Application Support/Lokkit";
const INPUT: AgentInput = {
	mode: "home", form: "start", cwd: "/Users/someone/project", bin: "/usr/local/bin/claude", prompt: "Discuss.",
	env: { PATH: "/usr/bin", HOME: "/Users/someone" }, session: "6f1e2d3c-4b5a-4968-8776-655443322110",
	mcp: { command: "/Applications/Lokkit.app/Contents/MacOS/Lokkit", args: ["/x/mcp.js"], env: { LOKKIT_TOKEN: "t" } },
	dataDir: DATA, conversation: CONVERSATION, pluginDir: "/Applications/Lokkit.app/plugin",
};

type Out = Record<string, unknown> | Error | null;
type Options = Record<string, any>;

function fakeSdk() {
	const fake = {
		prompts: [] as string[],
		options: undefined as unknown as Options,
		interrupts: 0,
		closed: false,
		queue: [] as Out[],
		wake: undefined as (() => void) | undefined,
		/** What supportedModels() returns; undefined makes it reject, as with no list. */
		models: undefined as unknown[] | undefined,
		/** M11c: what supportedCommands() returns; undefined makes it reject. */
		commands: undefined as unknown[] | undefined,
		/** M11c: each user message whole, to see client_composed. */
		messages: [] as Record<string, unknown>[],
		calls: [] as unknown[][],
		/** What each mcpServerStatus() returns, the last one again and again: a status by name. */
		servers: [] as Record<string, string>[],
		push(...messages: Out[]) {
			this.queue.push(...messages);
			this.wake?.();
		},
	};
	const fakeQuery = ({ prompt, options }: { prompt: AsyncIterable<{ message: { content: string } }>; options: Options }) => {
		fake.options = options;
		void (async () => {
			for await (const m of prompt) {
				fake.prompts.push(m.message.content);
				fake.messages.push(m as unknown as Record<string, unknown>);
			}
		})();
		async function* out() {
			for (;;) {
				if (fake.queue.length === 0) {
					await new Promise<void>((resolve) => (fake.wake = resolve));
					continue;
				}
				const next = fake.queue.shift()!;
				if (next === null) return;
				if (next instanceof Error) throw next;
				yield next;
			}
		}
		return Object.assign(out(), {
			interrupt: async () => void fake.interrupts++,
			supportedModels: async () => {
				if (!fake.models) throw new Error("no list");
				return fake.models;
			},
			mcpServerStatus: async () => {
				fake.calls.push(["mcpServerStatus"]);
				await new Promise((resolve) => setImmediate(resolve));
				const next = fake.servers.length > 1 ? fake.servers.shift() : fake.servers[0];
				if (!next) throw new Error("no answer");
				return Object.entries(next).map(([name, status]) => ({ name, status, error: "STDERR-SECRET" }));
			},
			reconnectMcpServer: async (name: string) => {
				fake.calls.push(["reconnectMcpServer", name]);
				if (name === "gone") throw new Error("no such server");
			},
			supportedCommands: async () => {
				if (!fake.commands) throw new Error("no list");
				return fake.commands;
			},
			setModel: async (model?: string) => void fake.calls.push(["setModel", model]),
			applyFlagSettings: async (settings: unknown) => void fake.calls.push(["applyFlagSettings", settings]),
			close: () => {
				fake.closed = true;
				fake.push(null);
			},
		});
	};
	return { fake, query: fakeQuery as unknown as typeof query };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const start = (id: string) => ({ type: "stream_event", event: { type: "message_start", message: { id } }, parent_tool_use_id: null, uuid: uuid() });
const delta = (text: string) => ({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, parent_tool_use_id: null, uuid: uuid() });
const assistant = (id: string, ...content: unknown[]) => ({ type: "assistant", message: { id, content }, parent_tool_use_id: null, uuid: uuid() });
const toolResult = (id: string, content: unknown, isError = false) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] }, parent_tool_use_id: null, uuid: uuid() });
const result = (extra: Record<string, unknown> = {}) => ({ type: "result", subtype: "success", is_error: false, result: "", errors: [], uuid: uuid(), ...extra });
const statuses = (events: ChatEvent[]) => events.filter((e) => e.type === "status").map((e) => (e as { status: string }).status);

function run(extra: Partial<Parameters<typeof startClaude>[1]> = {}, models?: unknown[], input: AgentInput = INPUT) {
	const { fake, query } = fakeSdk();
	fake.models = models;
	const events: ChatEvent[] = [];
	const session = startClaude(input, { onEvent: (e) => events.push(e), query, launch: "L", ...extra });
	return { fake, events, session };
}

test("invariant 2: the driver starts the user's claude itself, under the data-folder rule", async () => {
	const spawned: { command: string; args: string[]; options: Record<string, unknown> }[] = [];
	const child = Object.assign(new EventEmitter(), { pid: 4242, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
	const spawn = ((command: string, args: string[], options: Record<string, unknown>) => {
		spawned.push({ command, args, options });
		return child;
	}) as never;
	const { fake, session } = run({ spawn });
	assert.equal(session.pid, undefined);
	const env = { PATH: "/usr/bin", LOKKIT_SESSION: INPUT.session };
	fake.options.spawnClaudeCodeProcess({ command: "/usr/local/bin/claude", args: ["--output-format", "stream-json"], cwd: INPUT.cwd, env });
	assert.deepEqual(spawned, [{ command: SANDBOX_EXEC, args: ["-p", sandboxProfile([DATA]), "/usr/local/bin/claude", "--output-format", "stream-json"], options: { cwd: INPUT.cwd, env, stdio: ["pipe", "pipe", "pipe"], signal: undefined, detached: true } }]);
	assert.equal(session.pid, 4242);
	assert.deepEqual(fake.options.disallowedTools, [`Edit(/${DATA}/**)`]);
	assert.equal(fake.options.includePartialMessages, true);
	assert.equal(fake.options.sessionId, CONVERSATION);
	fake.push(null);
	child.emit("exit", 0, null);
	await session.exited;
});

test("rule 6: the keys of servers added in Lokkit go to claude over stdin, and are in no argument, environment or event", async () => {
	const spawned: { command: string; args: string[]; env: object }[] = [];
	const stdin = new PassThrough();
	let written = "";
	stdin.on("data", (chunk: Buffer) => (written += chunk.toString()));
	const child = Object.assign(new EventEmitter(), { pid: 4242, stdin, stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null as number | null, signalCode: null, killed: false, kill: () => true });
	const events: ChatEvent[] = [];
	// The SDK itself builds the command line; no process starts.
	const session = startClaude({ ...INPUT, addedServers: [{ name: "weather", command: "npx weather", env: { API_KEY: "ADDED-KEY" } }, { name: "docs", url: "https://docs.example/", token: "ADDED-TOKEN" }] }, {
		onEvent: (e) => events.push(e), launch: "L",
		spawn: ((command: string, args: string[], { env }: { env: object }) => (spawned.push({ command, args, env }), child)) as never,
	});
	for (let i = 0; i < 200 && !written.includes("ADDED-TOKEN"); i++) await new Promise((r) => setTimeout(r, 10));
	assert.ok(written.includes('"API_KEY":"ADDED-KEY"') && written.includes('"Authorization":"Bearer ADDED-TOKEN"'), "both arrive over stdin");
	assert.equal(spawned.length, 1);
	assert.ok(spawned[0]!.args.length > 5);
	assert.doesNotMatch(JSON.stringify([spawned, events]), /ADDED-KEY|ADDED-TOKEN/);
	child.exitCode = 0;
	child.stdout.end();
	child.emit("exit", 0, null);
	await session.close();
});

test("the user's servers: whether each started is told until none is still starting, then after each turn; without any, nothing is asked", async () => {
	const told: string[] = [];
	const onServer = (name: string, now: string) => void told.push(`${name} ${now}`);
	const none = run({ onServer });
	await tick();
	assert.deepEqual(none.fake.calls, [], "nothing on: nothing asked");
	await none.session.close();

	const { fake, events, session } = run({ onServer, serverWaitMs: 1 }, undefined, { ...INPUT, claudeServers: { github: { command: "/x" } }, addedServers: [{ name: "weather", command: "npx weather", env: {} }] });
	fake.servers.push({ github: "pending", weather: "failed", lokkit: "connected" }, { github: "connected", weather: "needs-auth", lokkit: "failed", other: "failed" });
	for (let i = 0; i < 100 && told.length < 2; i++) await new Promise((r) => setTimeout(r, 2));
	assert.deepEqual(told, ["weather failed", "github ready", "weather signIn"], "only the user's own, and only once it is no longer starting");
	const asked = fake.calls.length;
	await new Promise((r) => setTimeout(r, 20));
	assert.equal(fake.calls.length, asked, "none is still starting: no more reads");
	fake.servers = [{ github: "failed" }];
	session.send("Hello?");
	fake.push(result());
	for (let i = 0; i < 100 && told.length < 4; i++) await new Promise((r) => setTimeout(r, 2));
	assert.deepEqual(told.slice(3), ["github failed"]);
	fake.servers = [{ github: "needs-auth" }];
	session.send("And now?");
	fake.push(result());
	for (let i = 0; i < 100 && told.length < 5; i++) await new Promise((r) => setTimeout(r, 2));
	assert.equal(told.at(-1), "github signIn", "it needs the user's sign-in: not a failure to start");
	fake.servers = [];
	session.send("Again?");
	fake.push(result());
	await tick();
	assert.doesNotMatch(JSON.stringify([events, told]), /STDERR-SECRET/, "a server's own error goes nowhere");
	await session.close();
});

test("a server that didn't start is asked for again by name, one that can't be included, and then the list is read again", async () => {
	const told: string[] = [];
	const { fake, session } = run({ onServer: (name, now) => void told.push(`${name} ${now}`), serverWaitMs: 1 }, undefined, { ...INPUT, claudeServers: { github: { command: "/x" }, gone: { command: "/y" } } });
	fake.servers.push({ github: "failed", gone: "failed" }, { github: "connected", gone: "failed" });
	for (let i = 0; i < 100 && told.length < 2; i++) await new Promise((r) => setTimeout(r, 2));
	session.retryServers(["gone", "github"]);
	for (let i = 0; i < 100 && told.length < 4; i++) await new Promise((r) => setTimeout(r, 2));
	assert.deepEqual(fake.calls.filter(([name]) => name === "reconnectMcpServer"), [["reconnectMcpServer", "gone"], ["reconnectMcpServer", "github"]]);
	assert.ok(told.slice(2).includes("github ready"), told.join());
	await session.ready;
	await session.close();
});

test("two turns: deltas, then the whole text; a message sent mid-turn waits for the turn to end", async () => {
	const { fake, events, session } = run();
	fake.push({ type: "system", subtype: "init", session_id: CONVERSATION, apiKeySource: "none", uuid: uuid() });
	session.send("Hello?");
	await tick();
	assert.deepEqual(fake.prompts, ["Hello?"]);
	fake.push(start("msg_1"), delta("Hi"), delta(" there"), assistant("msg_1", { type: "text", text: "Hi there." }));
	await tick();
	session.send("And again?");
	await tick();
	assert.deepEqual(fake.prompts, ["Hello?"], "held until the turn's result");
	fake.push(result());
	await tick();
	assert.deepEqual(fake.prompts, ["Hello?", "And again?"]);
	fake.push(assistant("msg_2", { type: "text", text: "Again." }), result());
	await tick();
	assert.deepEqual(events.filter((e) => e.type !== "status"), [
		{ type: "conversation", id: CONVERSATION },
		{ type: "user", id: "L-user-1", text: "Hello?" },
		{ type: "delta", id: "msg_1", text: "Hi" },
		{ type: "delta", id: "msg_1", text: " there" },
		{ type: "text", id: "msg_1", text: "Hi there." },
		{ type: "user", id: "L-user-2", text: "And again?" },
		{ type: "text", id: "msg_2", text: "Again." },
	]);
	assert.deepEqual(statuses(events), ["idle", "working", "working", "idle"]);
	// Invariant 6: nothing from init (sign-in method, account) becomes an event.
	assert.doesNotMatch(JSON.stringify(events), /apiKeySource|none/);
	await session.close();
});

test("a tool call opens running and closes ok or failed, with its output and, for Edit, a diff", async () => {
	const { fake, events, session } = run();
	session.send("Go.");
	fake.push(
		assistant("msg_1", { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls -la", description: "List" } }),
		toolResult("toolu_1", [{ type: "text", text: "a\nb" }]),
		assistant("msg_2", { type: "tool_use", id: "toolu_2", name: "Edit", input: { file_path: "/p/a.ts", old_string: "x", new_string: "y\nz" } }),
		toolResult("toolu_2", "no such file", true),
		result(),
	);
	await tick();
	assert.deepEqual(events.filter((e) => e.type === "tool"), [
		{ type: "tool", id: "toolu_1", name: "Bash", summary: "ls -la", state: "running" },
		{ type: "tool", id: "toolu_1", name: "Bash", summary: "ls -la", state: "ok", detail: "a\nb" },
		{ type: "tool", id: "toolu_2", name: "Edit", summary: "/p/a.ts", state: "running", diff: "-x\n+y\n+z" },
		{ type: "tool", id: "toolu_2", name: "Edit", summary: "/p/a.ts", state: "failed", detail: "no such file", diff: "-x\n+y\n+z" },
	]);
	assert.equal(summarize("Mystery", { n: 1, label: "thing" }), "thing");
	assert.equal(summarize("Mystery", {}), "Mystery");
	await session.close();
});

test("a question: AskUserQuestion becomes a question card, the answer goes back, other permission requests are declined", async () => {
	const { fake, events, session } = run();
	session.send("Ask me.");
	await tick();
	const questions = [{ question: "Which colour?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "" }, { label: "Blue", description: "" }] }];
	const signal = new AbortController().signal;
	const decided = fake.options.canUseTool("AskUserQuestion", { questions }, { signal });
	await tick();
	const card = events.find((e) => e.type === "question");
	assert.deepEqual(card, { type: "question", id: "L-ask-2", questions });
	assert.equal(statuses(events).at(-1), "waiting");
	assert.equal(session.answer("L-ask-99", { "Which colour?": "Blue" }), false);
	assert.equal(session.answer("L-ask-2", { "Which colour?": "Blue" }), true);
	assert.deepEqual(await decided, { behavior: "allow", updatedInput: { questions, answers: { "Which colour?": "Blue" } } });
	assert.equal(statuses(events).at(-1), "working");
	assert.equal(session.answer("L-ask-2", { "Which colour?": "Red" }), false, "answered once");
	const denied = await fake.options.canUseTool("Bash", { command: "rm -rf /" }, { signal });
	assert.equal(denied.behavior, "deny");
	assert.ok(events.some((e) => e.type === "notice" && e.text.includes("Bash")));
	await session.close();
});

test("stop interrupts the turn; the interrupted result reads as stopped, and an unrequested one as an error", async () => {
	const { fake, events, session } = run();
	session.send("Long job.");
	await tick();
	const signal = new AbortController().signal;
	const pending = fake.options.canUseTool("AskUserQuestion", { questions: [{ question: "Q?", header: "", options: [{ label: "A", description: "" }] }] }, { signal });
	await session.stop();
	assert.equal(fake.interrupts, 1);
	assert.equal((await pending).behavior, "deny", "a pending question is withdrawn");
	fake.push(result({ subtype: "error_during_execution", is_error: true, errors: [] }));
	await tick();
	assert.deepEqual(events.filter((e) => e.type === "notice").at(-1), { type: "notice", id: events.filter((e) => e.type === "notice").at(-1)!.id, level: "info", text: "Stopped." });
	assert.equal(statuses(events).at(-1), "idle");
	await session.stop();
	assert.equal(fake.interrupts, 1, "nothing to stop when idle");
	session.send("Again.");
	fake.push(result({ subtype: "error_during_execution", is_error: true, errors: ["API overloaded"] }));
	await tick();
	const last = events.filter((e) => e.type === "notice").at(-1);
	assert.ok(last?.type === "notice" && last.level === "error" && last.text === "API overloaded");
	await session.close();
});

test("an SDK error ends the session with an error status", async () => {
	const { fake, events, session } = run();
	session.send("Hi.");
	fake.push(new Error("Claude Code process exited with code 1"));
	await session.exited;
	assert.deepEqual(events.at(-1), { type: "status", status: "error", error: "Claude Code process exited with code 1" });
	session.send("Ignored.");
	assert.deepEqual(fake.prompts, ["Hi."]);
});

test("close ends the query and the session", async () => {
	const { fake, events, session } = run();
	await session.close();
	assert.equal(fake.closed, true);
	assert.deepEqual(events.at(-1), { type: "status", status: "ended" });
});

test("invariant 10: malformed SDK messages are dropped, never thrown", async () => {
	const { fake, events, session } = run();
	session.send("Hi.");
	fake.push(
		{ type: "assistant", message: null, parent_tool_use_id: null, uuid: uuid() },
		{ type: "assistant", message: { id: "msg_x", content: "not an array" }, parent_tool_use_id: null, uuid: uuid() },
		assistant("msg_y", null, 5, { type: "tool_use", id: 7, name: "Bash", input: {} }, { type: "text", text: 3 }),
		{ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "orphan" } }, parent_tool_use_id: null, uuid: uuid() },
		toolResult("toolu_unknown", "x"),
		assistant("msg_sub", { type: "text", text: "from a sub-agent" }),
		{ type: "something_new", uuid: uuid() },
		result(),
	);
	(fake.queue.at(-3) as Record<string, unknown>).parent_tool_use_id = "toolu_task";
	await tick();
	assert.deepEqual(events.filter((e) => e.type !== "status" && e.type !== "conversation" && e.type !== "user"), [{ type: "text", id: "msg_y", text: "" }]);
	assert.equal(statuses(events).at(-1), "idle");
	await session.close();
});

test("history reads the conversation's earlier messages as chat events", async () => {
	const calls: unknown[] = [];
	const read = (async (id: string, options: unknown) => {
		calls.push([id, options]);
		return [
			{ type: "user", uuid: uuid(), session_id: id, message: { role: "user", content: "First question" }, parent_tool_use_id: null, parent_agent_id: null },
			{ type: "assistant", uuid: uuid(), session_id: id, message: { id: "msg_h1", content: [{ type: "text", text: "Answer." }, { type: "tool_use", id: "toolu_h", name: "Read", input: { file_path: "/p/a.md" } }] }, parent_tool_use_id: null, parent_agent_id: null },
			{ type: "user", uuid: uuid(), session_id: id, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_h", content: "text" }] }, parent_tool_use_id: null, parent_agent_id: null },
			{ type: "assistant", uuid: uuid(), session_id: id, message: { id: "msg_sub", content: [{ type: "text", text: "sub" }] }, parent_tool_use_id: "toolu_t", parent_agent_id: null },
		];
	}) as unknown as typeof getSessionMessages;
	const { session } = run({ getSessionMessages: read });
	const history = await session.history();
	assert.deepEqual(calls, [[CONVERSATION, { dir: INPUT.cwd }]]);
	assert.deepEqual(history.map((e) => e.type), ["user", "text", "tool", "tool"]);
	assert.deepEqual(history[0], { type: "user", id: history[0]!.type === "user" ? history[0]!.id : "", text: "First question" });
	assert.deepEqual(history.at(-1), { type: "tool", id: "toolu_h", name: "Read", summary: "/p/a.md", state: "ok", detail: "text" });
	await session.close();
});

const P = INPUT.cwd;
/** A tool result carrying Claude Code's own data, as a live SDK user message does (A1). */
const toolDone = (id: string, data: unknown, content: unknown = "ok", isError = false) => ({ ...toolResult(id, content, isError), tool_use_result: data });
async function toolEvents(...messages: Out[]) {
	const { fake, events, session } = run();
	session.send("Go.");
	fake.push(...messages, result());
	await tick();
	await session.close();
	return events.filter((e) => e.type === "tool");
}
const hunk = (oldStart: number, oldLines: number, newStart: number, newLines: number, lines: string[]) => ({ oldStart, oldLines, newStart, newLines, lines });

test("chat previews: a finished Edit or Write with structuredPatch is a unified diff with real line numbers, from the session's folder", async () => {
	const edit = assistant("m1", { type: "tool_use", id: "e1", name: "Edit", input: { file_path: `${P}/src/a.ts`, old_string: "x", new_string: "y" } });
	const one = await toolEvents(edit, toolDone("e1", { filePath: `${P}/src/a.ts`, originalFile: "a\nx\nb", structuredPatch: [hunk(1, 3, 1, 3, [" a", "-x", "+y", " b"])] }));
	assert.deepEqual(one[0], { type: "tool", id: "e1", name: "Edit", summary: "src/a.ts", state: "running", diff: "-x\n+y" }, "the running event keeps today's text");
	assert.equal(one[1]!.type === "tool" && one[1]!.diff, "--- src/a.ts\n@@ -1,3 +1,3 @@\n a\n-x\n+y\n b");
	const two = await toolEvents(edit, toolDone("e1", { originalFile: "…", structuredPatch: [hunk(2, 1, 2, 1, ["-x", "+y"]), hunk(40, 2, 40, 1, ["-p", "-- q", "+r"])] }));
	assert.equal(two[1]!.type === "tool" && two[1]!.diff, "--- src/a.ts\n@@ -2,1 +2,1 @@\n-x\n+y\n@@ -40,2 +40,1 @@\n-p\n-- q\n+r");
	// A new file: an empty patch with type "create" (Write) or originalFile null (Edit) is one all-added hunk.
	const write = assistant("m2", { type: "tool_use", id: "w1", name: "Write", input: { file_path: `${P}/new.sh`, content: "#!/bin/sh\necho hi\n" } });
	const created = await toolEvents(write, toolDone("w1", { type: "create", filePath: `${P}/new.sh`, content: "", originalFile: null, structuredPatch: [] }));
	assert.equal(created[1]!.type === "tool" && created[1]!.diff, "--- new.sh\n@@ -0,0 +1,2 @@\n+#!/bin/sh\n+echo hi");
	const newEdit = await toolEvents(assistant("m3", { type: "tool_use", id: "e2", name: "Edit", input: { file_path: "/elsewhere/b.ts", old_string: "", new_string: "one" } }), toolDone("e2", { originalFile: null, structuredPatch: [] }));
	assert.equal(newEdit[1]!.type === "tool" && newEdit[1]!.diff, "--- /elsewhere/b.ts\n@@ -0,0 +1,1 @@\n+one", "a path outside the folder stays whole");
	assert.equal(newEdit[1]!.type === "tool" && newEdit[1]!.summary, "/elsewhere/b.ts");
});

test("chat previews: an empty, missing or malformed structuredPatch, or two results in one message, keeps today's text", async () => {
	const edit = assistant("m1", { type: "tool_use", id: "e1", name: "Edit", input: { file_path: `${P}/a.ts`, old_string: "x", new_string: "y" } });
	const today = "-x\n+y";
	for (const data of [
		{ originalFile: "x", structuredPatch: [] },
		{ type: "update", originalFile: null, structuredPatch: [] },
		{ originalFile: "x" },
		undefined,
		"Error: no such file",
		{ structuredPatch: "@@ -1 +1 @@" },
		{ structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, lines: ["-x"] }] },
		{ structuredPatch: [hunk(1, 1, 1, 1, ["-x", 5 as unknown as string])] },
	]) {
		const events = await toolEvents(edit, toolDone("e1", data));
		assert.equal(events[1]!.type === "tool" && events[1]!.diff, today, JSON.stringify(data));
	}
	// A Write update too large to diff (originalFile null, type "update") is not a new file.
	const write = assistant("m2", { type: "tool_use", id: "w1", name: "Write", input: { file_path: `${P}/big.txt`, content: "a" } });
	const big = await toolEvents(write, toolDone("w1", { type: "update", originalFile: null, structuredPatch: [] }));
	assert.equal(big[1]!.type === "tool" && big[1]!.diff, "+a");
	// Two tool_result blocks in one message: the data can't be matched to one, so neither uses it.
	const both = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "e1", content: "ok" }, { type: "tool_result", tool_use_id: "e3", content: "ok" }] }, parent_tool_use_id: null, uuid: uuid(), tool_use_result: { structuredPatch: [hunk(1, 1, 1, 1, ["-x", "+y"])] } };
	const events = await toolEvents(edit, assistant("m3", { type: "tool_use", id: "e3", name: "Edit", input: { file_path: `${P}/c.ts`, old_string: "p", new_string: "q" } }), both);
	assert.deepEqual(events.filter((e) => e.type === "tool" && e.state === "ok").map((e) => e.type === "tool" && e.diff), [today, "-p\n+q"]);
});

test("chat previews: Bash carries the whole command on both events when its summary line doesn't show all of it", async () => {
	for (const command of ["cd src &&\nnpm test", "x".repeat(300), "echo  a", "echo\ta"]) {
		const events = await toolEvents(assistant("m1", { type: "tool_use", id: "b1", name: "Bash", input: { command } }), toolResult("b1", "out"));
		assert.deepEqual(events.map((e) => e.type === "tool" && e.state), ["running", "ok"]);
		for (const e of events) assert.equal(e.type === "tool" && e.command, command, JSON.stringify(command));
	}
	const plain = await toolEvents(assistant("m1", { type: "tool_use", id: "b1", name: "Bash", input: { command: "ls -la" } }), toolResult("b1", "out"));
	for (const e of plain) assert.ok(e.type === "tool" && !("command" in e), "no command when the summary is the command");
	const read = await toolEvents(assistant("m1", { type: "tool_use", id: "r1", name: "Read", input: { file_path: `${P}/docs/a.md` } }), toolResult("r1", "text"));
	assert.equal(read[0]!.type === "tool" && read[0]!.summary, "docs/a.md");
	const nb = await toolEvents(assistant("m1", { type: "tool_use", id: "n1", name: "NotebookEdit", input: { notebook_path: `${P}/n.ipynb`, new_source: "x" } }), toolResult("n1", "ok"));
	assert.equal(nb[0]!.type === "tool" && nb[0]!.summary, "n.ipynb");
	assert.equal(summarize("Read", { file_path: "/p/ab/x" }, "/p/a"), "/p/ab/x");
});

test("chat previews: replayed history has no tool_use_result, so edits keep today's text, with paths from the session's folder", async () => {
	const read = (async (id: string) => [
		{ type: "assistant", uuid: uuid(), session_id: id, message: { id: "msg_h", content: [{ type: "tool_use", id: "toolu_e", name: "Edit", input: { file_path: `${P}/a.ts`, old_string: "x", new_string: "y" } }] }, parent_tool_use_id: null, parent_agent_id: null },
		{ type: "user", uuid: uuid(), session_id: id, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_e", content: "ok" }] }, tool_use_result: { structuredPatch: [hunk(1, 1, 1, 1, ["-x", "+y"])] }, parent_tool_use_id: null, parent_agent_id: null },
	]) as unknown as typeof getSessionMessages;
	const { session } = run({ getSessionMessages: read });
	const history = await session.history();
	assert.deepEqual(history.at(-1), { type: "tool", id: "toolu_e", name: "Edit", summary: "a.ts", state: "ok", detail: "ok", diff: "-x\n+y" });
	await session.close();
});

test("M8b: each launch puts its own random prefix on the ids it numbers, so two launches' rows never share an id", async () => {
	const ids = [run({ launch: undefined }), run({ launch: undefined })].map(({ events, session }) => {
		session.send("Same text");
		return (events.find((e) => e.type === "user") as { id: string }).id;
	});
	for (const id of ids) assert.match(id, /^[0-9a-f]{8}-user-1$/);
	assert.notEqual(ids[0], ids[1]);
});

test("M8b: Claude reports supportedModels() as its list with the conversation's choice, and setModel changes model and effort in the running session", async () => {
	const listed = [
		{ value: "default", displayName: "Default (recommended)", description: "", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high"] },
		{ value: "fable", resolvedModel: "claude-fable-5-2", displayName: "Fable 5.2", description: "", supportsEffort: true, supportedEffortLevels: ["low", "max"] },
		{ value: "claude-haiku-4-5-20251001", displayName: "Haiku 4.5", description: "", supportsEffort: false },
	];
	const { fake, events, session } = run({}, listed, { ...INPUT, model: "fable", effort: "low" });
	await tick();
	const models = [{ id: "default", label: "Default (recommended)", efforts: ["low", "medium", "high"] }, { id: "fable", label: "Fable 5.2", efforts: ["low", "max"] }, { id: "claude-haiku-4-5-20251001", label: "Haiku 4.5", efforts: [] }];
	assert.deepEqual(events.filter((e) => e.type === "models"), [{ type: "models", models, model: "fable", effort: "low" }]);
	assert.equal((fake.options as { model?: string }).model, "fable");
	assert.equal((fake.options as { effort?: string }).effort, "low");

	await session.setModel("default", "high");
	await session.setModel("claude-haiku-4-5-20251001", undefined);
	assert.deepEqual(fake.calls, [["setModel", "default"], ["applyFlagSettings", { effortLevel: "high" }], ["setModel", "claude-haiku-4-5-20251001"], ["applyFlagSettings", { effortLevel: null }]]);
	assert.deepEqual(events.filter((e) => e.type === "models").slice(1).map((e) => [(e as { model?: string }).model, (e as { effort?: string }).effort]), [["default", "high"], ["claude-haiku-4-5-20251001", undefined]]);
	// No list reported: no models event, and launch options carry no model.
	const plain = run();
	await tick();
	assert.ok(!plain.events.some((e) => e.type === "models"));
	assert.ok(!("model" in plain.fake.options) && !("effort" in plain.fake.options));
});

test("M8b: a handoff goes before the first message the agent gets, once, even when held; the user row shows the user's text", async () => {
	const { fake, events, session } = run({}, undefined, { ...INPUT, handoff: "RECORD" });
	fake.push({ type: "system", subtype: "init", session_id: CONVERSATION, apiKeySource: "none", uuid: uuid() });
	session.send("Hello?");
	session.send("Again?");
	await tick();
	assert.deepEqual(fake.prompts, ["RECORD\n\nHello?"]);
	fake.push(assistant("msg_1", { type: "text", text: "Hi." }), result());
	await tick();
	assert.deepEqual(fake.prompts, ["RECORD\n\nHello?", "Again?"]);
	assert.deepEqual(events.filter((e) => e.type === "user").map((e) => (e as { text: string }).text), ["Hello?", "Again?"]);
	fake.push(null);
	await session.exited;
});

// ── M11a T4: attachments (ADR-0033) ──

const EXTRAS = {
	attachments: [{ kind: "image" as const, path: "/a/shot.png" }, { kind: "folder" as const, path: "/a/src" }, { kind: "file" as const, path: "/a/gone", missing: true as const }],
	note: "Attached by the user in Lokkit:\n- image: /a/shot.png (included in this message)\n- folder: /a/src\n- file: /a/gone (missing when sent)",
	images: [{ type: "image/png" as const, data: "QUJD" }],
};

test("M11a T4: without attachments the content is the plain string it always was; with images, their blocks then one text block", async () => {
	const { fake, events, session } = run();
	fake.push({ type: "system", subtype: "init", session_id: CONVERSATION, apiKeySource: "none", uuid: uuid() });
	session.send("Plain");
	await tick();
	assert.deepEqual(fake.prompts, ["Plain"]);
	fake.push(assistant("msg_1", { type: "text", text: "Hi." }), result());
	await tick();

	session.send("Look at this", undefined, EXTRAS);
	await tick();
	assert.deepEqual(fake.prompts[1], [
		{ type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } },
		{ type: "text", text: `Look at this\n\n${EXTRAS.note}` },
	]);
	fake.push(assistant("msg_2", { type: "text", text: "Seen." }), result());
	await tick();

	// Attachments with no image inline: a string again, the note after the text. No text: the note alone.
	const paths = { attachments: [{ kind: "folder" as const, path: "/a/src" }], note: "Attached by the user in Lokkit:\n- folder: /a/src", images: [] };
	session.send("Read it", undefined, paths);
	await tick();
	assert.equal(fake.prompts[2], `Read it\n\n${paths.note}`);
	fake.push(assistant("msg_3", { type: "text", text: "Read." }), result());
	await tick();
	session.send("", undefined, paths);
	await tick();
	assert.equal(fake.prompts[3], paths.note);

	// The user's row: their own text and what they attached, never Lokkit's note.
	assert.deepEqual(events.filter((e) => e.type === "user"), [
		{ type: "user", id: "L-user-1", text: "Plain" },
		{ type: "user", id: "L-user-2", text: "Look at this", attachments: EXTRAS.attachments },
		{ type: "user", id: "L-user-3", text: "Read it", attachments: paths.attachments },
		{ type: "user", id: "L-user-4", text: "", attachments: paths.attachments },
	]);
	fake.push(null);
	await session.exited;
});

test("M11a T4: a message held while a turn runs keeps its images, and the handoff goes before the text and the note after", async () => {
	const { fake, events, session } = run({}, undefined, { ...INPUT, handoff: "RECORD" });
	fake.push({ type: "system", subtype: "init", session_id: CONVERSATION, apiKeySource: "none", uuid: uuid() });
	session.send("First", undefined, EXTRAS);
	session.send("Second", undefined, { ...EXTRAS, images: [{ type: "image/gif" as const, data: "R0lG" }, { type: "image/webp" as const, data: "UklG" }] });
	session.send("Third");
	await tick();
	assert.deepEqual(fake.prompts, [[
		{ type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } },
		{ type: "text", text: `RECORD\n\nFirst\n\n${EXTRAS.note}` },
	]]);
	fake.push(assistant("msg_1", { type: "text", text: "One." }), result());
	await tick();
	assert.deepEqual(fake.prompts[1], [
		{ type: "image", source: { type: "base64", media_type: "image/gif", data: "R0lG" } },
		{ type: "image", source: { type: "base64", media_type: "image/webp", data: "UklG" } },
		{ type: "text", text: `Second\n\n${EXTRAS.note}` },
	]);
	fake.push(assistant("msg_2", { type: "text", text: "Two." }), result());
	await tick();
	assert.equal(fake.prompts[2], "Third");
	assert.deepEqual(events.filter((e) => e.type === "user").map((e) => [(e as { text: string }).text, (e as { attachments?: unknown[] }).attachments?.length]), [["First", 3], ["Second", 3], ["Third", undefined]]);
	fake.push(null);
	await session.exited;
});

test("M11a T4: claude.ts is still the only file that imports the Agent SDK", () => {
	const dir = fileURLToPath(new URL("..", import.meta.url));
	for (const file of readdirSync(dir, { recursive: true }).map(String)) {
		if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file) || file.endsWith("main/claude.ts")) continue;
		assert.doesNotMatch(readFileSync(join(dir, file), "utf8"), /from "@anthropic-ai\//, file);
	}
});

test("M11b T4: a message's prompt goes to Claude in place of its text, after the handoff and before the note; the row keeps the readable text", async () => {
	const { fake, events, session } = run({}, undefined, { ...INPUT, handoff: "RECORD" });
	fake.push({ type: "system", subtype: "init", session_id: CONVERSATION, apiKeySource: "none", uuid: uuid() });
	const paths = { attachments: [{ kind: "folder" as const, path: "/a/src" }], note: "Attached by the user in Lokkit:\n- folder: /a/src", images: [] };
	session.send("Use /review", undefined, { ...paths, prompt: "Use [use the skill lokkit:review]" });
	await tick();
	assert.equal(fake.prompts[0], `RECORD\n\nUse [use the skill lokkit:review]\n\n${paths.note}`);
	fake.push(assistant("msg_1", { type: "text", text: "Ok." }), result());
	await tick();
	session.send("Plain after");
	await tick();
	assert.equal(fake.prompts[1], "Plain after");
	assert.deepEqual(events.filter((e) => e.type === "user").map((e) => (e as { text: string }).text), ["Use /review", "Plain after"]);
	await session.close();
});

// --- M11c: native commands ------------------------------------------------------------------------

/** Claude Code 2.1.352's own entries for the candidates (P19), and one that isn't Claude's. */
const LISTED = [
	{ name: "compact", description: "Free up context", argumentHint: "<optional custom summarization instructions>", builtin: true },
	{ name: "context", description: "Show current context usage", argumentHint: "", builtin: true },
	{ name: "usage", description: "Show session cost", argumentHint: "", aliases: ["cost", "stats"], builtin: true },
	{ name: "clear", description: "Start a new session", argumentHint: "", aliases: ["reset", "new"], builtin: true },
	{ name: "deploy", description: "A user's command", argumentHint: "" },
];
/** A local command's output, as Claude sends it (R1): a message from model <synthetic>. */
const synthetic = (text: string) => ({ type: "assistant", message: { id: `syn-${uuid()}`, model: "<synthetic>", role: "assistant", content: [{ type: "text", text }] }, parent_tool_use_id: null, uuid: uuid() });
const commandRows = (events: ChatEvent[]) => events.filter((e) => e.type === "command");

function commandRun(listed: unknown[] | null = LISTED, extra: Partial<Parameters<typeof startClaude>[1]> = {}, input: AgentInput = INPUT) {
	const { fake, query } = fakeSdk();
	// null: the listing fails.
	fake.commands = listed ?? undefined;
	const events: ChatEvent[] = [];
	const session = startClaude(input, { onEvent: (e) => events.push(e), query, launch: "L", ...extra });
	return { fake, events, session };
}

test("M11c T3: Claude lists only its builtin candidates, in every mode; none from a listing without builtin markers or a failed one", async () => {
	for (const mode of ["home", "plan", "build"] as const) {
		const { fake, session } = commandRun(LISTED, {}, { ...INPUT, mode });
		assert.deepEqual(await session.commands(), ["claude.context", "claude.usage", "claude.compact"], mode);
		fake.push(null);
		await session.exited;
		assert.deepEqual(await session.commands(), [], "an ended session lists none");
	}
	for (const listed of [null, LISTED.map(({ builtin: _b, ...rest }) => rest), [], "nonsense" as unknown as unknown[]]) {
		const { fake, session } = commandRun(listed);
		assert.deepEqual(await session.commands(), [], JSON.stringify(listed));
		fake.push(null);
		await session.exited;
	}
});

test("M11c T3: alias shadowing fails closed: another command named or aliased like a candidate removes it; a builtin alias counts", async () => {
	const { fake, session } = commandRun([
		...LISTED,
		{ name: "compact", description: "A project's compact", argumentHint: "" },
		{ name: "ctx", aliases: ["context"], description: "A plugin's", argumentHint: "" },
	]);
	assert.deepEqual(await session.commands(), ["claude.usage"]);
	fake.push(null);
	await session.exited;
	// The canonical name listed only as a builtin's alias still counts as Claude's own.
	const aliased = commandRun([{ name: "cost", aliases: ["usage", "stats"], description: "", argumentHint: "", builtin: true }]);
	assert.deepEqual(await aliased.session.commands(), ["claude.usage"]);
	aliased.fake.push(null);
	await aliased.session.exited;
});

test("M11c T3: /context runs natively once: its output is the row's (never an agent reply), the handoff waits, and the next message is a normal turn", async () => {
	const { fake, events, session } = commandRun(LISTED, {}, { ...INPUT, handoff: "HANDOFF" });
	assert.deepEqual(await session.runCommand("claude.context", {}), { ok: true });
	await tick();
	assert.deepEqual(fake.prompts, ["/context"]);
	assert.equal(fake.messages[0]!.client_composed, undefined, "normal dispatch: the CLI runs its own command");
	fake.push(synthetic("## Context Usage\n12k of 200k"), result({ result: "## Context Usage\n12k of 200k" }));
	await tick();
	assert.deepEqual(commandRows(events), [
		{ type: "command", id: "L-command-1", name: "context", state: "running" },
		{ type: "command", id: "L-command-1", name: "context", state: "done", detail: "## Context Usage\n12k of 200k" },
	]);
	assert.ok(!events.some((e) => e.type === "text" || e.type === "user" || e.type === "notice"), "no agent reply, user row or notice");
	session.send("Next?");
	await tick();
	assert.deepEqual(fake.prompts, ["/context", "HANDOFF\n\nNext?"], "the handoff went with the first message, not the command");
	fake.push(assistant("msg_9", { type: "text", text: "Sure." }), result());
	await tick();
	assert.deepEqual(events.filter((e) => e.type === "text"), [{ type: "text", id: "msg_9", text: "Sure." }]);
	assert.deepEqual(statuses(events), ["idle", "working", "idle", "working", "idle"]);
	fake.push(null);
	await session.exited;
});

test("M11c T3: /usage takes its output from the result when no synthetic message came; /compact sends its checked instructions on one line", async () => {
	const { fake, events, session } = commandRun();
	await session.runCommand("claude.usage", {});
	await tick();
	fake.push(result({ result: "You are on a plan." }));
	await tick();
	assert.deepEqual(commandRows(events).at(-1), { type: "command", id: "L-command-1", name: "usage", state: "done", detail: "You are on a plan." });
	assert.deepEqual(await session.runCommand("claude.compact", { instructions: "  Keep the file names.  " }), { ok: true });
	await tick();
	assert.deepEqual(fake.prompts, ["/usage", "/compact Keep the file names."]);
	fake.push({ type: "system", subtype: "compact_boundary", uuid: uuid() }, { type: "user", message: { role: "user", content: "This session is being continued… <local-command-stdout>Compacted </local-command-stdout>" }, parent_tool_use_id: null, uuid: uuid() }, result());
	await tick();
	assert.deepEqual(commandRows(events).at(-1), { type: "command", id: "L-command-2", name: "compact", state: "done" });
	assert.ok(!events.some((e) => e.type === "user"), "the summary Claude carries forward is never the user's row");
	assert.deepEqual(await session.runCommand("claude.compact", {}), { ok: true });
	await tick();
	assert.equal(fake.prompts.at(-1), "/compact");
	fake.push(null);
	await session.exited;
});

test("M11c T3: arguments are checked before anything runs: unknown keys, non-text, several lines, over the limit; ids not listed or not Claude's", async () => {
	const { fake, events, session } = commandRun(LISTED.filter((c) => c.name !== "usage"));
	for (const [values, error] of [
		[{ instructions: "a\nb" }, "Instructions must be one line of plain text. Nothing ran."],
		[{ instructions: `a${String.fromCodePoint(0x2028)}b` }, "Instructions must be one line of plain text. Nothing ran."],
		[{ instructions: "x".repeat(2001) }, "Instructions can be at most 2,000 characters. Nothing ran."],
		[{ instructions: 5 }, "Instructions must be text. Nothing ran."],
		[{ other: "x" }, "/compact doesn't take that argument. Nothing ran."],
		[[], "The command's arguments aren't valid. Nothing ran."],
		[null, "The command's arguments aren't valid. Nothing ran."],
	] as const) assert.deepEqual(await session.runCommand("claude.compact", values), { ok: false, error }, JSON.stringify(values));
	for (const id of ["claude.usage", "codex.compact", "claude.clear", "context", "__proto__"]) assert.deepEqual(await session.runCommand(id, {}), { ok: false, error: "Claude Code can't run that command here. Nothing ran." }, id);
	assert.deepEqual(await session.runCommand("claude.compact", { instructions: "x".repeat(2000) }), { ok: true });
	await tick();
	assert.equal(fake.prompts.length, 1, "only the valid run went");
	assert.equal(commandRows(events).length, 1);
	fake.push(null);
	await session.exited;
});

test("M11c T3: no run while Claude works or a message waits; a message sent during a run waits for its end", async () => {
	const { fake, events, session } = commandRun();
	session.send("Working?");
	await tick();
	assert.deepEqual(await session.runCommand("claude.context", {}), { ok: false, error: "Commands run when Claude is idle. Nothing ran." });
	fake.push(result());
	await tick();
	assert.deepEqual(await session.runCommand("claude.context", {}), { ok: true });
	assert.deepEqual(await session.runCommand("claude.context", {}), { ok: false, error: "Commands run when Claude is idle. Nothing ran." }, "never twice at once");
	session.send("After?");
	await tick();
	assert.deepEqual(fake.prompts, ["Working?", "/context"], "held until the command's result");
	fake.push(synthetic("out"), result());
	await tick();
	assert.deepEqual(fake.prompts, ["Working?", "/context", "After?"]);
	assert.equal(commandRows(events).filter((e) => e.state === "running").length, 1, "run once");
	fake.push(null);
	await session.exited;
});

test("M11c T3: Stop reads stopped on the row with no notice; a failed run fails it with Claude's reason; the next turn works", async () => {
	const { fake, events, session } = commandRun();
	await session.runCommand("claude.compact", {});
	await tick();
	await session.stop();
	assert.equal(fake.interrupts, 1);
	fake.push(result({ subtype: "error_during_execution", is_error: true }));
	await tick();
	assert.deepEqual(commandRows(events).at(-1), { type: "command", id: "L-command-1", name: "compact", state: "stopped" });
	await session.runCommand("claude.compact", {});
	await tick();
	fake.push(result({ subtype: "error_during_execution", is_error: true, errors: ["Not enough messages to compact."] }));
	await tick();
	assert.deepEqual(commandRows(events).at(-1), { type: "command", id: "L-command-2", name: "compact", state: "failed", error: "Not enough messages to compact." });
	await session.runCommand("claude.context", {});
	await tick();
	fake.push(result({ is_error: true, result: "Context unavailable." }));
	await tick();
	assert.deepEqual(commandRows(events).at(-1), { type: "command", id: "L-command-3", name: "context", state: "failed", error: "Context unavailable." });
	assert.ok(!events.some((e) => e.type === "notice"), "the rows carry the ends; no notice repeats them");
	session.send("Still there?");
	await tick();
	assert.equal(fake.prompts.at(-1), "Still there?");
	fake.push(null);
	await session.exited;
});

test("M11c T3: a run past the limit is interrupted once and fails with Lokkit's reason; the session ending mid-run fails the row", async () => {
	const { fake, events, session } = commandRun(LISTED, { commandTimeoutMs: 20 });
	await session.runCommand("claude.compact", {});
	await new Promise((r) => setTimeout(r, 60));
	assert.equal(fake.interrupts, 1);
	fake.push(result({ subtype: "error_during_execution", is_error: true }));
	await tick();
	assert.deepEqual(commandRows(events).at(-1), { type: "command", id: "L-command-1", name: "compact", state: "failed", error: "/compact didn't finish within 0 minutes, so Lokkit stopped it." });
	await session.runCommand("claude.context", {});
	await tick();
	fake.push(null);
	await session.exited;
	assert.deepEqual(commandRows(events).at(-1), { type: "command", id: "L-command-2", name: "context", state: "failed", error: "The session ended before the command finished." });
	assert.deepEqual(await session.runCommand("claude.context", {}), { ok: false, error: "The session has ended. Nothing ran." });
});

test("M11c T3: typed text that would dispatch goes with client_composed, so it stays text; other text keeps normal delivery", async () => {
	const { fake, session } = commandRun();
	for (const text of ["/compact", "  /context please", "Please /context", "hello", "@src/a.ts what is this?"]) {
		session.send(text);
		await tick();
		fake.push(result());
		await tick();
	}
	assert.deepEqual(fake.messages.map((m) => [m.message && (m.message as { content: string }).content, m.client_composed ?? false]), [
		["/compact", true], ["  /context please", true], ["Please /context", false], ["hello", false], ["@src/a.ts what is this?", false],
	]);
	fake.push(null);
	await session.exited;
});

test("M11c review: a command that appears mid-session under the same name takes Lokkit's away, from the list and from a run", async () => {
	const { fake, events, session } = commandRun();
	assert.ok((await session.commands()).includes("claude.compact"));
	fake.commands = [...LISTED, { name: "compact", description: "A project's compact", argumentHint: "" }];
	assert.deepEqual(await session.runCommand("claude.compact", {}), { ok: false, error: "Claude Code can't run that command here. Nothing ran." });
	assert.deepEqual(await session.commands(), ["claude.context", "claude.usage"]);
	await tick();
	assert.deepEqual(fake.prompts, [], "nothing reached Claude");
	assert.equal(commandRows(events).length, 0);
	fake.push(null);
	await session.exited;
});

test("L19: each question's end is reported once by its id: answered with the answers, stopped, or withdrawn; a message sent meanwhile ends none", async () => {
	const { fake, events, session } = run();
	const questions = [{ question: "Which?", header: "", multiSelect: false, options: [{ label: "A", description: "" }] }];
	const ends = () => events.filter((e) => e.type === "settled");
	const ask = (signal = new AbortController().signal) => fake.options.canUseTool("AskUserQuestion", { questions }, { signal });
	const ids = () => events.filter((e) => e.type === "question").map((e) => (e as { id: string }).id);
	session.send("Ask me.");
	await tick();
	void ask();
	void ask();
	await tick();
	session.send("Unrelated.");
	assert.deepEqual(ends(), [], "Claude still waits: the message goes after the turn");
	assert.equal(session.answer(ids()[1]!, { "Which?": "A" }), true);
	assert.equal(session.answer(ids()[1]!, { "Which?": "A" }), false);
	assert.deepEqual(ends(), [{ type: "settled", id: ids()[1], how: "answered", answers: { "Which?": "A" } }], "only the one answered");
	await session.stop();
	assert.deepEqual(ends().slice(1), [{ type: "settled", id: ids()[0], how: "stopped" }]);
	fake.push(result({ subtype: "error_during_execution", is_error: true, errors: [] }));
	await tick();
	const gone = new AbortController();
	void ask(gone.signal);
	await tick();
	gone.abort();
	assert.deepEqual(ends().at(-1), { type: "settled", id: ids()[2], how: "withdrawn" }, "Claude moved on by itself");
	void ask();
	await tick();
	await session.close();
	assert.deepEqual(ends().at(-1), { type: "settled", id: ids()[3], how: "withdrawn" }, "the session ended");
	assert.equal(ends().length, 4);
});

// --- Usage: a short process of its own, against a fake SDK that starts a real, harmless process ---

const PERSONAL = { session: { total_cost_usd: 4.2 }, subscription_type: "max", account: { email: "someone@example.com" } };
const RATES = {
	five_hour: { utilization: 28, utilization_precise: 28.4, resets_at: "2026-12-26T18:30:00Z" },
	seven_day: { utilization: 6, resets_at: "2026-12-30T15:00:00Z" },
	seven_day_oauth_apps: { utilization: 50, resets_at: null },
	seven_day_opus: null,
	seven_day_sonnet: { utilization: 81, resets_at: null },
	model_scoped: [{ display_name: "Fable", utilization: 100, resets_at: "2026-12-30T15:00:00Z" }, { display_name: "Sonnet", utilization: 12, resets_at: null }, { display_name: "New", utilization: null, resets_at: null }, null],
	extra_usage: { is_enabled: true, monthly_limit: 50, used_credits: 12, utilization: 24, currency: "USD" },
};
const USAGE_INPUT = { bin: "/usr/local/bin/claude", cwd: "/", dataDir: DATA, env: { PATH: "/usr/bin" } };

/** `answer` is what the usage call gives, "hang" for never, or "missing" for an SDK without it. `program` is a shell script in the agent's place. */
function usageRun(answer: unknown, { program = "exec /bin/sleep 60", ...deps }: { program?: string; timeoutMs?: number; signal?: AbortSignal } = {}) {
	const seen = { prompts: 0, options: {} as Options, closed: 0, asked: [] as unknown[], spawned: [] as string[], child: undefined as ChildProcess | undefined };
	const fakeQuery = ({ prompt, options }: { prompt: AsyncIterable<unknown>; options: Options }) => {
		seen.options = options;
		void (async () => {
			for await (const _ of prompt) seen.prompts++;
		})();
		options.spawnClaudeCodeProcess({ command: options.pathToClaudeCodeExecutable, args: ["--print"], cwd: "/", env: options.env });
		return {
			close: () => void seen.closed++,
			...(answer === "missing" ? {} : {
				usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async (opts: unknown) => {
					seen.asked.push(opts);
					if (answer instanceof Error) throw answer;
					return answer === "hang" ? new Promise(() => {}) : answer;
				},
			}),
		};
	};
	const result = readClaudeUsage(USAGE_INPUT, {
		...deps,
		query: fakeQuery as unknown as typeof query,
		spawn: ((command: string, args: string[], options: object) => {
			seen.spawned = [command, ...args];
			return (seen.child = spawn("/bin/sh", ["-c", program], options));
		}) as never,
	});
	// macOS answers EPERM for a group whose last process has died and isn't collected yet.
	const gone = () => assert.throws(() => process.kill(-seen.child!.pid!, 0), /ESRCH|EPERM/, "the read's process group has ended");
	return { seen, result, gone };
}

test("usage: Claude Code's limits come back as what is left, and nothing of the account; no message is sent and the process ends", async () => {
	const { seen, result, gone } = usageRun({ ...PERSONAL, rate_limits_available: true, rate_limits: RATES });
	const answer = await result;
	gone();
	assert.ok(answer.ok);
	assert.ok(!Number.isNaN(Date.parse(answer.at)));
	assert.deepEqual(answer.limits, [
		{ window: "5h", label: "5 hours", left: 72, resetsAt: "2026-12-26T18:30:00.000Z" },
		{ window: "weekly", label: "Weekly", left: 94, resetsAt: "2026-12-30T15:00:00.000Z" },
		{ window: "weekly", label: "Weekly · Sonnet", scoped: true, left: 19 },
		{ window: "weekly", label: "Weekly · Fable", scoped: true, left: 0, resetsAt: "2026-12-30T15:00:00.000Z" },
	]);
	assert.deepEqual(Object.keys(answer).sort(), ["at", "limits", "ok"]);
	assert.doesNotMatch(JSON.stringify(answer), /max|example|cost|credit|USD|extra/i, "invariant 6");
	assert.deepEqual(seen.spawned, [SANDBOX_EXEC, "-p", sandboxProfile([DATA]), "/usr/local/bin/claude", "--print"], "invariant 2");
	assert.deepEqual(seen.asked, [{ skipBehaviors: true }]);
	assert.equal(seen.prompts, 0);
	assert.equal(seen.closed, 1);
	assert.deepEqual([seen.options.tools, seen.options.mcpServers, seen.options.persistSession, seen.options.plugins], [[], {}, false, undefined]);
});

test("usage: an account with no plan limits has none; an answer that isn't one is no answer", () => {
	assert.deepEqual(claudeLimits({ ...PERSONAL, rate_limits_available: false, rate_limits: null }), []);
	assert.deepEqual(claudeLimits({ rate_limits_available: true, rate_limits: { five_hour: null, seven_day: { utilization: null, resets_at: null }, model_scoped: "x" } }), []);
	for (const bad of [null, undefined, "text", 7, [], {}, { rate_limits_available: "yes", rate_limits: RATES }, { rate_limits_available: true, rate_limits: null }]) assert.equal(claudeLimits(bad), null);
});

test("usage: a missing SDK method, a malformed answer, an error, an early exit, the time limit and an abort each fail in Lokkit's words, and end the process", async () => {
	const failed = { ok: false, error: "Lokkit couldn't read Claude Code's limits." };
	const abort = new AbortController();
	const runs = {
		missing: usageRun("missing"),
		malformed: usageRun({ rate_limits: 3 }),
		error: usageRun(new Error("someone@example.com is over the limit")),
		exits: usageRun("hang", { program: "exit 3" }),
		// It leaves a process of its own behind, in its group.
		timeout: usageRun("hang", { program: "/bin/sleep 60 & exec /bin/sleep 60", timeoutMs: 100 }),
		abort: usageRun("hang", { signal: abort.signal }),
	};
	abort.abort();
	for (const [name, { result, gone, seen }] of Object.entries(runs)) {
		assert.deepEqual(await result, failed, name);
		gone();
		assert.equal(seen.closed, 1, name);
	}
	const before = usageRun("hang", { signal: abort.signal });
	assert.deepEqual(await before.result, failed);
	assert.equal(before.seen.child, undefined, "an abort that came first starts nothing");
});

// ── The account's connectors: the same short process, against a fake SDK. No connector is loaded. ──

const ACCOUNT = { email: "someone@example.com", organization: "Org", subscriptionType: "max", apiProvider: "firstParty" };
const listed = (states: Record<string, string>) => Object.entries(states).map(([name, status]) => ({ name: `claude.ai ${name}`, status, source: "claudeai", scope: "claudeai", config: { type: "claudeai-proxy", url: `https://mcp.example/${name}`, id: `id-${name}` } }));
const got = (states: Record<string, boolean>) => Object.entries(states).map(([name, needsSignIn]) => ({ name: `claude.ai ${name}`, url: `https://mcp.example/${name}`, id: `id-${name}`, needsSignIn }));

/** `looks` is what each `mcpServerStatus()` gives, the last one again and again; "hang" never answers. */
function connectorRun(looks: unknown[], { info = ACCOUNT as unknown, program = "exec /bin/sleep 60", limits = {}, signal }: { info?: unknown; program?: string; limits?: Parameters<typeof readConnectors>[1] extends { limits?: infer L } | undefined ? L : never; signal?: AbortSignal } = {}) {
	const seen = { prompts: 0, looks: 0, closed: 0, options: {} as Options, spawned: [] as string[], child: undefined as ChildProcess | undefined };
	const give = async (value: unknown) => {
		if (value instanceof Error) throw value;
		return value === "hang" ? new Promise(() => {}) : value;
	};
	const fakeQuery = ({ prompt, options }: { prompt: AsyncIterable<unknown>; options: Options }) => {
		seen.options = options;
		void (async () => {
			for await (const _ of prompt) seen.prompts++;
		})();
		options.spawnClaudeCodeProcess({ command: options.pathToClaudeCodeExecutable, args: ["--print"], cwd: "/", env: options.env });
		return { close: () => void seen.closed++, accountInfo: () => give(info), mcpServerStatus: () => give(looks[Math.min(seen.looks++, looks.length - 1)]) };
	};
	const result = readConnectors(USAGE_INPUT, {
		limits: { everyMs: 5, noneMs: 60, settleMs: 200, timeoutMs: 5000, ...limits }, ...(signal ? { signal } : {}), query: fakeQuery as unknown as typeof query,
		spawn: ((command: string, args: string[], options: object) => {
			seen.spawned = [command, ...args];
			return (seen.child = spawn("/bin/sh", ["-c", program], options));
		}) as never,
	});
	const gone = () => {
		assert.throws(() => process.kill(-seen.child!.pid!, 0), /ESRCH|EPERM/, "the read's process group has ended");
		assert.deepEqual([seen.closed, seen.prompts], [1, 0]);
	};
	return { seen, result, gone };
}

test("connectors: late ones are waited for until none is connecting; no message is sent, nothing of the account comes back and the process ends", async () => {
	const { seen, result, gone } = connectorRun([[], [], listed({ Gmail: "pending", Notes: "pending" }), listed({ Gmail: "connected", Notes: "pending" }), listed({ Gmail: "connected", Notes: "needs-auth" })]);
	assert.deepEqual(await result, { ok: true, account: "account", connectors: got({ Gmail: false, Notes: true }) });
	gone();
	assert.equal(seen.looks, 5);
	assert.deepEqual(seen.spawned, [SANDBOX_EXEC, "-p", sandboxProfile([DATA]), "/usr/local/bin/claude", "--print"], "invariant 2");
	assert.deepEqual([seen.options.tools, seen.options.mcpServers, seen.options.persistSession, seen.options.settingSources, seen.options.strictMcpConfig], [[], {}, false, [], false]);
});

test("connectors: none after a while is none; one that never settles is listed as it is; an API key or no sign-in isn't asked for any", async () => {
	const runs = {
		none: [connectorRun([[]]), { ok: true, account: "account", connectors: [] }],
		slow: [connectorRun([listed({ Gmail: "connected", Slow: "pending" })]), { ok: true, account: "account", connectors: got({ Gmail: false, Slow: false }) }],
		key: [connectorRun(["hang"], { info: { tokenSource: "none", apiKeySource: "ANTHROPIC_API_KEY" } }), { ok: true, account: "key", connectors: [] }],
		out: [connectorRun(["hang"], { info: { tokenSource: "none" } }), { ok: true, account: "none", connectors: [] }],
	} as const;
	for (const [name, [{ result, gone }, answer]] of Object.entries(runs)) {
		assert.deepEqual(await result, answer, name);
		gone();
	}
	assert.ok(runs.none[0].seen.looks > 1);
	assert.deepEqual([runs.key[0].seen.looks, runs.out[0].seen.looks], [0, 0]);
});

test("connectors: an error, an early exit, the time limit and an abort each fail in Lokkit's words, and end the process", async () => {
	const abort = new AbortController();
	const runs = {
		error: connectorRun([new Error("someone@example.com can't")]),
		account: connectorRun([[]], { info: new Error("no") }),
		exits: connectorRun([listed({ Gmail: "pending" })], { program: "exit 3" }),
		timeout: connectorRun(["hang"], { program: "/bin/sleep 60 & exec /bin/sleep 60", limits: { timeoutMs: 100 } }),
		abort: connectorRun([[]], { signal: abort.signal }),
	};
	abort.abort();
	for (const [name, { result, gone }] of Object.entries(runs)) {
		assert.deepEqual(await result, { ok: false, error: "Lokkit couldn't read your connectors from Claude Code." }, name);
		gone();
	}
});

// ── Browser sign-ins (settings README §9): the same short process, against a fake SDK. No browser opens. ──

const WEB = { ...USAGE_INPUT, name: "notes", url: "https://mcp.example/mcp" };
/** `looks` as in connectorRun, for the one server; `calls` are the SDK's two untyped calls. */
function signInRun(looks: string[], calls: Record<string, unknown> = {}, input: Partial<Parameters<typeof claudeSignIn>[0]> = {}, exit = 0) {
	const seen = { asked: [] as string[], prompts: 0, looks: 0, options: {} as Options, spawned: [] as string[][], children: [] as ChildProcess[] };
	const fakeQuery = ({ prompt, options }: { prompt: AsyncIterable<unknown>; options: Options }) => {
		seen.options = options;
		void (async () => {
			for await (const _ of prompt) seen.prompts++;
		})();
		options.spawnClaudeCodeProcess({ command: options.pathToClaudeCodeExecutable, args: ["--print"], cwd: "/", env: options.env });
		const recorded = Object.fromEntries(Object.entries(calls).map(([call, answer]) => [call, async (name: string) => {
			seen.asked.push(`${call} ${name}`);
			if (answer instanceof Error) throw answer;
			return answer;
		}]));
		return { close: () => {}, mcpServerStatus: async () => [{ name: "notes", status: looks[Math.min(seen.looks++, looks.length - 1)], error: "It said no." }], ...recorded };
	};
	const agent = claudeSignIn({ ...WEB, ...input }, {
		everyMs: 2, query: fakeQuery as unknown as typeof query,
		spawn: ((command: string, args: string[], options: object) => {
			seen.spawned.push([command, ...args]);
			const child = spawn("/bin/sh", ["-c", args.includes("login") ? `exit ${exit}` : "exec /bin/sleep 60"], options);
			seen.children.push(child);
			return child;
		}) as never,
	});
	const ended = async () => {
		await agent.end();
		for (const child of seen.children) assert.throws(() => process.kill(-child.pid!, 0), /ESRCH|EPERM/, "its process group has ended");
		assert.equal(seen.prompts, 0, "no message is sent");
	};
	return { agent, seen, ended };
}

test("sign-in, Claude Code: needed, started, finished once it connects, and signed out, with one server under the session's own name and address", async () => {
	const { agent, seen, ended } = signInRun(["pending", "needs-auth", "needs-auth", "needs-auth", "needs-auth", "connected"], { mcpAuthenticate: { authUrl: "https://auth.example/a", requiresUserAction: true }, mcpClearAuth: {} });
	assert.equal(await agent.state(), "needed");
	const { address, done } = await agent.start();
	assert.equal(address, "https://auth.example/a");
	await done;
	assert.equal(await agent.state(), "signedIn");
	await agent.out();
	assert.deepEqual(seen.asked, ["mcpAuthenticate notes", "mcpClearAuth notes"]);
	const session = claudeOptions({ ...INPUT, addedServers: [{ name: "notes", url: WEB.url }] }).options as Options;
	assert.deepEqual(seen.options.mcpServers, { notes: session.mcpServers!.notes }, "as a session gets it");
	assert.deepEqual([seen.options.tools, seen.options.persistSession, seen.options.strictMcpConfig], [[], false, true]);
	assert.deepEqual(seen.spawned, [[SANDBOX_EXEC, "-p", sandboxProfile([DATA]), "/usr/local/bin/claude", "--print"]], "invariant 2, and one process for all of it");
	await ended();
});

test("sign-in, Claude Code: one already signed in opens nothing; a server it can't reach, a refusal and a process that stops fail with its words", async () => {
	const already = signInRun(["connected"], { mcpAuthenticate: {} });
	assert.equal((await already.agent.start()).address, undefined);
	assert.deepEqual(already.seen.asked, []);
	await already.ended();
	const down = signInRun(["failed"]);
	await assert.rejects(down.agent.state(), /It said no\./);
	await down.ended();
	const refused = signInRun(["needs-auth"], { mcpAuthenticate: new Error("Dynamic Client Registration rejected (HTTP 403)") });
	await assert.rejects(refused.agent.start(), /rejected \(HTTP 403\)/);
	await refused.ended();
	const stopped = signInRun(["pending"]);
	const state = stopped.agent.state();
	stopped.seen.children[0]!.kill("SIGKILL");
	await assert.rejects(state, /Claude Code stopped/);
	await stopped.ended();
});

test("sign-in, Claude Code: without the SDK's call, or a CLI that doesn't know it, it can't; a server from the user's own settings uses `claude mcp login`", async () => {
	for (const calls of [{}, { mcpAuthenticate: new Error("Unsupported control request subtype: mcp_authenticate"), mcpClearAuth: new Error("Unsupported control request subtype: mcp_clear_auth") }]) {
		const { agent, ended } = signInRun(["needs-auth"], calls);
		await assert.rejects(agent.start(), CantSignIn);
		await assert.rejects(agent.out(), CantSignIn);
		await ended();
		const found = { type: "http", url: "https://mcp.example/mcp", headers: { "X-Team": "a" } };
		for (const code of [0, 1]) {
			const own = signInRun(["needs-auth"], calls, { url: undefined, found }, code);
			const { address, done } = await own.agent.start();
			assert.equal(address, undefined, "the CLI opens the browser itself");
			await (code === 0 ? done : assert.rejects(done, /ended with code 1/));
			assert.deepEqual(own.seen.options.mcpServers, { notes: found }, "headers included");
			assert.deepEqual(own.seen.spawned[1], [SANDBOX_EXEC, "-p", sandboxProfile([DATA]), "/usr/local/bin/claude", "mcp", "login", "notes"]);
			await own.ended();
		}
	}
	assert.equal(readFileSync(new URL("./claude.ts", import.meta.url), "utf8").match(/as unknown as Block\)\[call\]/g)?.length, 1, "one place calls them");
});

// ── Emails (rule 1): made-up tools named as Gmail's, and a fake query. Nothing is sent. ──

const MAIL: AgentInput = { ...INPUT, addedServers: [{ name: "claude_ai_Gmail", command: "fake-mail", env: {} }] };
const SEND = "mcp__claude_ai_Gmail__send_message";
type Decision = { behavior: string; message?: string; updatedInput?: unknown };

function mailbox(input: AgentInput = MAIL) {
	const made = run({}, undefined, input);
	let calls = 0;
	return {
		...made,
		/** The agent calls a tool; its answer, once there is one, is in `decided`. */
		call(tool: string, toolInput: Record<string, unknown>, { signal = new AbortController().signal, agentID }: { signal?: AbortSignal; agentID?: string } = {}) {
			const toolUseID = `toolu_${++calls}`;
			const asked = { toolUseID, decided: undefined as Decision | undefined };
			void (made.fake.options.canUseTool(tool, toolInput, { signal, toolUseID, ...(agentID ? { agentID } : {}) }) as Promise<Decision>).then((d) => (asked.decided = d));
			return asked;
		},
		cards: () => made.events.filter((e) => e.type === "email"),
		ends: () => made.events.flatMap((e) => (e.type === "emailed" ? [[e.id, e.state, ...(e.reason ? [e.reason] : [])]] : [])),
		notices: () => made.events.flatMap((e) => (e.type === "notice" ? [e.text] : [])),
	};
}

test("invariant 1: an email waits for the user, with every field; Send allows that exact call once, and it is Sending until its tool answers", async () => {
	const { fake, events, session, call, cards, ends } = mailbox();
	assert.deepEqual(fake.options.settings.permissions, { ask: [SEND, "mcp__claude_ai_Gmail__reply", "mcp__claude_ai_Gmail__forward"] });
	session.send("Tell Ana.");
	await tick();
	const input = { to: ["ana@example.com"], cc: "cy@example.com", bcc: "di@example.com", subject: "Lunch", body: "Hi", htmlBody: "<p>Hi</p>", attachments: ["a.pdf"], sendAt: { hour: 9 } };
	const copy = structuredClone(input);
	const asked = call(SEND, input);
	await tick();
	const [card] = cards();
	assert.deepEqual(card, {
		type: "email", id: "L-email-2", kind: "send", body: "Hi", html: "<p>Hi</p>",
		fields: [{ label: "To", value: "ana@example.com" }, { label: "Cc", value: "cy@example.com" }, { label: "Bcc", value: "di@example.com" }, { label: "Subject", value: "Lunch" }, { label: "Attachments", value: "a.pdf" }, { label: "sendAt", value: '{"hour":9}' }],
	});
	assert.equal(statuses(events).at(-1), "waiting");
	assert.equal(asked.decided, undefined, "nothing goes out before the click");
	session.send("And Bo.");
	await tick();
	assert.equal(asked.decided, undefined, "a message is no click");
	assert.equal(session.answerEmail!("L-email-99", true), false);
	assert.equal(session.answer("L-email-2", { q: "a" }), false, "an answer to a question is no click");
	assert.equal(session.answerEmail!("L-email-2", true), true);
	assert.deepEqual(ends(), [["L-email-2", "sending"]], "said before the tool can run");
	await tick();
	assert.deepEqual(asked.decided, { behavior: "allow", updatedInput: copy }, "the input unchanged");
	assert.equal(statuses(events).at(-1), "working");
	for (const send of [true, false]) assert.equal(session.answerEmail!("L-email-2", send), false, "a second click is refused");
	fake.push(toolResult(asked.toolUseID, "Sent."));
	await tick();
	assert.deepEqual(ends(), [["L-email-2", "sending"], ["L-email-2", "sent"]]);
	await session.close();
	assert.equal(ends().length, 2, "its end is final");
});

test("invariant 1: Don't send denies the call and says so to the agent; a tool that refuses is Not sent with its reason, and one cut off is unknown", async () => {
	const { fake, session, call, ends, cards } = mailbox();
	session.send("Tell Ana.");
	const no = call("mcp__claude_ai_Gmail__reply", { messageId: "m1", body: "Yes" });
	await tick();
	assert.deepEqual(cards()[0], { type: "email", id: "L-email-2", kind: "reply", fields: [{ label: "messageId", value: "m1" }], body: "Yes" }, "no recipient given: no To");
	assert.equal(session.answerEmail!("L-email-2", false), true);
	assert.equal(session.answerEmail!("L-email-2", true), false, "answered once");
	await tick();
	assert.deepEqual(no.decided, { behavior: "deny", message: "The user chose not to send this email. Ask what to change." });
	fake.push(toolResult(no.toolUseID, "The user chose not to send this email.", true));
	const said = async (text: string) => {
		const one = call("mcp__claude_ai_Gmail__forward", { messageId: "m1", to: "a@b.c" });
		await tick();
		const { id } = cards().at(-1) as { id: string };
		session.answerEmail!(id, true);
		fake.push(toolResult(one.toolUseID, text, true));
		await tick();
		return ends().at(-1)!.slice(1);
	};
	assert.deepEqual(await said("No such address."), ["notSent", "No such address."]);
	for (const lost of ["MCP error -32001: Request timed out", "MCP error -32000: Connection closed"]) assert.deepEqual(await said(lost), ["unknown"], lost);
	assert.deepEqual(ends()[0], ["L-email-2", "notSent"]);
	await session.close();
});

test("invariant 1: a saved draft, an email too long to show, any other tool, and an email in a planner or a Build are declined with a notice and no card", async () => {
	const { session, call, cards, notices, ends } = mailbox();
	session.send("Send it.");
	const draft = call(SEND, { draftId: "d1" });
	const long = call(SEND, { to: "a@b.c", body: "x".repeat(50_001) });
	const other = call("mcp__claude_ai_Gmail__delete_label", { id: "x" });
	await tick();
	assert.equal(draft.decided?.message, "Lokkit can't show the user this draft, so it wasn't sent. Call the tool again with the whole email instead.");
	assert.match(long.decided!.message!, /too long for Lokkit to show the user whole, so it wasn't sent/);
	assert.deepEqual([draft, long, other].map((c) => c.decided?.behavior), ["deny", "deny", "deny"]);
	assert.deepEqual(notices().slice(0, 2), ["Lokkit didn't send an email: it was a saved draft, and Lokkit can't show you its text.", "Lokkit didn't send an email: it's too long to show you whole."]);
	assert.match(notices()[2]!, /delete_label; Lokkit doesn't approve tools one by one/);
	assert.deepEqual([cards(), ends()], [[], []]);
	await session.close();
	for (const mode of ["plan", "build"] as const) {
		const worker = mailbox({ ...MAIL, mode });
		assert.equal(worker.fake.options.settings.permissions.ask.length, 3, "the rule still stops it");
		const asked = worker.call(SEND, { to: "a@b.c", body: "Hi" });
		await tick();
		assert.equal(asked.decided?.behavior, "deny", mode);
		assert.deepEqual(worker.cards(), []);
		await worker.session.close();
	}
});

test("invariant 1: Stop, close, a session that ends and a call Claude withdraws send nothing; an email cut off after Send is unknown", async () => {
	const waiting = async (box = mailbox()) => {
		box.session.send("Tell Ana.");
		const asked = box.call(SEND, { to: "a@b.c", body: "Hi" });
		await tick();
		return { ...box, asked, id: (box.cards()[0] as { id: string }).id };
	};
	// `close` is also what a switch of agent and quitting do to the old session (sessions.ts).
	for (const [how, end] of [["stop", (b) => b.session.stop()], ["close", (b) => b.session.close()], ["exit", async (b) => (b.fake.push(null), b.session.exited)], ["crash", async (b) => (b.fake.push(new Error("gone")), b.session.exited)]] as [string, (b: Awaited<ReturnType<typeof waiting>>) => Promise<void>][]) {
		const box = await waiting();
		await end(box);
		await tick();
		assert.equal(box.asked.decided?.behavior, "deny", how);
		assert.deepEqual(box.ends(), [[box.id, "notSent"]], how);
		assert.equal(box.session.answerEmail!(box.id, true), false, `${how}: a late click sends nothing`);
		assert.equal(box.asked.decided?.behavior, "deny");

		const sent = await waiting();
		sent.session.answerEmail!(sent.id, true);
		await end(sent);
		if (how === "stop") sent.fake.push(toolResult(sent.asked.toolUseID, "Interrupted by user", true), result({ subtype: "error_during_execution", is_error: true }));
		await tick();
		assert.deepEqual(sent.ends(), [[sent.id, "sending"], [sent.id, "unknown"]], `${how} after Send`);
		await sent.session.close();
	}
	// Stopped after Send, but the tool had answered: sent.
	const done = await waiting();
	done.session.answerEmail!(done.id, true);
	await done.session.stop();
	done.fake.push(toolResult(done.asked.toolUseID, "Sent."), result({ subtype: "error_during_execution", is_error: true }));
	await tick();
	assert.deepEqual(done.ends().at(-1), [done.id, "sent"]);
	// And one asked for while the turn is being stopped never shows.
	await done.session.close();
	const late = await waiting();
	await late.session.stop();
	const after = late.call(SEND, { to: "a@b.c" });
	await tick();
	assert.deepEqual([after.decided?.behavior, late.cards().length], ["deny", 1]);
	await late.session.close();
	const gone = new AbortController();
	const box = mailbox();
	box.session.send("Tell Ana.");
	const asked = box.call(SEND, { to: "a@b.c" }, { signal: gone.signal });
	await tick();
	gone.abort();
	await tick();
	assert.deepEqual([asked.decided?.behavior, box.ends().at(-1)?.[1], statuses(box.events).at(-1)], ["deny", "notSent", "working"]);
	const already = box.call(SEND, { to: "a@b.c" }, { signal: gone.signal });
	await tick();
	assert.deepEqual([already.decided?.behavior, box.cards().length], ["deny", 1]);
	await box.session.close();
});

test("invariant 1: two emails at once are two cards, each with its own click; a subagent's waits too, also after the turn has ended, and its own result ends it", async () => {
	const { fake, events, session, call, cards, ends } = mailbox();
	session.send("Tell both.");
	const one = call(SEND, { to: "one@example.com" });
	const two = call(SEND, { to: "two@example.com" }, { agentID: "sub-1" });
	await tick();
	const [a, b] = cards().map((c) => (c as { id: string }).id);
	session.answerEmail!(b!, true);
	await tick();
	assert.deepEqual([one.decided, two.decided?.behavior, statuses(events).at(-1)], [undefined, "allow", "waiting"], "the other still waits");
	session.answerEmail!(a!, false);
	await tick();
	assert.deepEqual([one.decided?.behavior, statuses(events).at(-1)], ["deny", "working"]);
	const sub = toolResult(two.toolUseID, [{ type: "text", text: "Sent." }]);
	sub.parent_tool_use_id = "toolu_task" as never;
	fake.push(sub);
	await tick();
	assert.deepEqual(ends(), [[b, "sending"], [a, "notSent"], [b, "sent"]]);
	// With a question open too, an email's click leaves the conversation waiting.
	void fake.options.canUseTool("AskUserQuestion", { questions: [{ question: "Q?", header: "", options: [{ label: "A", description: "" }] }] }, { signal: new AbortController().signal, toolUseID: "q" });
	call(SEND, { to: "four@example.com" });
	await tick();
	session.answerEmail!((cards().at(-1) as { id: string }).id, false);
	assert.equal(statuses(events).at(-1), "waiting");
	session.answer((events.findLast((e) => e.type === "question") as { id: string }).id, { "Q?": "A" });
	assert.equal(statuses(events).at(-1), "working");
	// A subagent in the background asks as the turn ends: it still reads as waiting, and Stop sends nothing.
	const back = call(SEND, { to: "three@example.com" }, { agentID: "sub-2" });
	await tick();
	fake.push(result());
	await tick();
	assert.deepEqual(events.filter((e) => e.type === "status").at(-1), { type: "status", status: "waiting", turnEnded: true });
	await session.stop();
	await tick();
	assert.deepEqual([back.decided?.behavior, statuses(events).at(-1), fake.interrupts], ["deny", "idle", 0]);
	await session.close();
});

test("told: each turn's end is signaled once, before a message that waited starts the next and before idle; a Stop's too, and none for a session that ends", async () => {
	const { fake, query } = fakeSdk();
	const events: ChatEvent[] = [];
	const seen: string[] = [];
	const session = startClaude(INPUT, { query, launch: "L", onEvent: (e) => events.push(e), onTurnEnd: () => seen.push(`end after ${statuses(events).join(" ")}`) });
	session.send("Hello?");
	session.send("And again?");
	await tick();
	fake.push(result());
	await tick();
	assert.deepEqual([seen, fake.prompts], [["end after idle working"], ["Hello?", "And again?"]]);
	fake.push(result());
	await tick();
	assert.deepEqual([seen.at(-1), statuses(events)], ["end after idle working working", ["idle", "working", "working", "idle"]]);
	session.send("Long job.");
	await session.stop();
	fake.push(result({ subtype: "error_during_execution", is_error: true, errors: [] }));
	await tick();
	assert.equal(seen.length, 3);
	session.send("Bye.");
	fake.push(new Error("Claude Code process exited with code 1"));
	await session.exited;
	assert.equal(seen.length, 3);
});

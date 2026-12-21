import { strict as assert } from "node:assert";
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { getSessionMessages, query } from "@anthropic-ai/claude-agent-sdk";
import { startClaude, summarize } from "./claude.ts";
import { SANDBOX_EXEC, sandboxProfile, type AgentInput, type ChatEvent } from "./policy.ts";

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
		calls: [] as unknown[][],
		push(...messages: Out[]) {
			this.queue.push(...messages);
			this.wake?.();
		},
	};
	const fakeQuery = ({ prompt, options }: { prompt: AsyncIterable<{ message: { content: string } }>; options: Options }) => {
		fake.options = options;
		void (async () => {
			for await (const m of prompt) fake.prompts.push(m.message.content);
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

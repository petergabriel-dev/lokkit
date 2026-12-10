// Lokkit's MCP server, as the CLIs see it: a stdio relay with no state of its own (M3). Each session's
// CLI starts one, on Electron's Node (ELECTRON_RUN_AS_NODE=1), with LOKKIT_SOCKET and LOKKIT_TOKEN set
// at launch. It answers initialize, ping and tools/list itself and forwards each tools/call to the app
// over the Unix socket, one connection and one JSON line each way. It writes nothing anywhere: if the
// app can't be reached, the call is an error result the agent sees.
//
// Newline-delimited JSON-RPC 2.0 on stdio; stdout carries protocol messages only. Standard library
// only, and nothing from src/app/ (no Electron).
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { TOOLS } from "./tools.ts";

const CONNECT_MS = 5_000;
const REPLY_MS = 60_000;
const MAX_REPLY_BYTES = 8 * 1024 * 1024;
const UNREACHABLE = "Lokkit's app can't be reached, so nothing was saved.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Result = { content: { type: "text"; text: string }[]; isError?: true };
type TraceKey = { name: string; uuid: boolean };

const socketPath = process.env.LOKKIT_SOCKET ?? "";
const token = process.env.LOKKIT_TOKEN ?? "";
const tracing = process.env.LOKKIT_MCP_TRACE === "1";
let initializeKeys: TraceKey[] = [];
let traced = false;
let pending = 0;
let closing = false;

const log = (...args: unknown[]) => console.error("[lokkit-mcp]", ...args);
const send = (message: Record<string, unknown>) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const errorResult = (text: string): Result => ({ content: [{ type: "text", text }], isError: true });

/** Key names, one level of nesting deep, each flagged if its value looks like a UUID. Never values. */
function keyNames(value: unknown, prefix = ""): TraceKey[] {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
	return Object.entries(value).flatMap(([key, inner]) => {
		const name = `${prefix}${key}`.replace(/[^\w.$:-]/g, "_").slice(0, 128);
		const own = { name, uuid: typeof inner === "string" && UUID.test(inner) };
		return prefix ? [own] : [own, ...keyNames(inner, `${name}.`)];
	}).slice(0, 100);
}

function envNames(): TraceKey[] {
	return Object.entries(process.env)
		.filter(([name]) => /CODEX|THREAD|SESSION/i.test(name))
		.map(([name, value]) => ({ name: name.replace(/[^\w.$:-]/g, "_").slice(0, 128), uuid: typeof value === "string" && UUID.test(value) }))
		.slice(0, 100);
}

/** One call to the app: connect, write one line, read one line. Never rejects. */
function forward(tool: unknown, args: unknown, meta: unknown): Promise<Result> {
	if (!socketPath || !token) return Promise.resolve(errorResult(UNREACHABLE));
	const request: Record<string, unknown> = { v: 1, token, tool, arguments: args ?? {} };
	if (tracing && !traced) {
		traced = true;
		request.trace = { initialize: initializeKeys, meta: keyNames(meta), env: envNames() };
	}
	return new Promise((resolve) => {
		let settled = false;
		const chunks: Buffer[] = [];
		let size = 0;
		const socket = connect(socketPath);
		const finish = (result: Result) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			socket.destroy();
			resolve(result);
		};
		let timer = setTimeout(() => finish(errorResult(UNREACHABLE)), CONNECT_MS);
		socket.on("error", () => finish(errorResult(UNREACHABLE)));
		socket.on("connect", () => {
			clearTimeout(timer);
			timer = setTimeout(() => finish(errorResult(UNREACHABLE)), REPLY_MS);
			socket.write(`${JSON.stringify(request)}\n`);
		});
		socket.on("data", (chunk: Buffer) => {
			const end = chunk.indexOf(0x0a);
			chunks.push(end === -1 ? chunk : chunk.subarray(0, end));
			size += chunk.length;
			if (size > MAX_REPLY_BYTES) return finish(errorResult("Lokkit's reply was too large to read."));
			if (end === -1) return;
			finish(parseReply(Buffer.concat(chunks).toString("utf8")));
		});
		socket.on("close", () => finish(errorResult(UNREACHABLE)));
	});
}

function parseReply(text: string): Result {
	try {
		const reply = JSON.parse(text) as Result;
		if (Array.isArray(reply?.content) && reply.content.every((c) => c?.type === "text" && typeof c.text === "string")) {
			return reply.isError === true ? { content: reply.content, isError: true } : { content: reply.content };
		}
	} catch {
		// fall through
	}
	return errorResult("Lokkit's app sent a reply the relay can't read.");
}

async function handle(message: unknown): Promise<void> {
	if (typeof message !== "object" || message === null || Array.isArray(message) || (message as { jsonrpc?: unknown }).jsonrpc !== "2.0") {
		log("ignoring a message that isn't JSON-RPC 2.0");
		return;
	}
	if (!("id" in message)) return; // notifications need no reply
	const { id, method, params } = message as { id: unknown; method?: unknown; params?: Record<string, unknown> };
	try {
		switch (method) {
			case "initialize": {
				if (tracing) initializeKeys = keyNames(params);
				const version = typeof params?.protocolVersion === "string" ? params.protocolVersion : "2025-06-18";
				return void send({ id, result: { protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: "lokkit", version: "0.0.0" } } });
			}
			case "ping":
				return void send({ id, result: {} });
			case "tools/list":
				return void send({ id, result: { tools: TOOLS } });
			case "tools/call":
				return void send({ id, result: await forward(params?.name, params?.arguments, params?._meta) });
			default:
				return void send({ id, error: { code: -32601, message: `Method not found: ${String(method)}` } });
		}
	} catch (error) {
		log("internal error:", error);
		send({ id, error: { code: -32603, message: "Internal error" } });
	}
}

const input = createInterface({ input: process.stdin });
input.on("line", (text) => {
	if (!text.trim()) return;
	let message: unknown;
	try {
		message = JSON.parse(text);
	} catch {
		log("ignoring malformed JSON");
		return;
	}
	// Not awaited: one slow call mustn't hold up ping or the next call.
	pending++;
	void handle(message).finally(() => {
		pending--;
		if (closing && pending === 0) process.exit(0);
	});
});
input.on("close", () => {
	closing = true;
	if (pending === 0) process.exit(0);
});

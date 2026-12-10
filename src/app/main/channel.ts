// The app's end of the MCP relay: a Unix socket at <userData>/run/mcp.sock (M3). Each relay call is one
// connection carrying one JSON line, { v: 1, token, tool, arguments }, answered with one JSON line,
// the tool result. The token names the session the relay was launched for; the agent never sees it
// as an argument, so a call acts only for that session (invariant 1).
//
// Invariant 7: this is Lokkit's only listener, and it listens on a path, never a port. No Electron
// here, so tests run it under plain Node.
import { randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { dirname } from "node:path";
import type { ToolResult } from "./tools.ts";

export const MAX_LINE_BYTES = 1024 * 1024;
export const MAX_CONNECTIONS = 64;
export const IDLE_MS = 10_000;
/** macOS allows 104 bytes in a socket path, including the terminator; this leaves room. */
export const MAX_SOCKET_PATH = 100;

const TOKEN = /^[0-9a-f]{64}$/;
const TOOL = /^[a-z_]{1,64}$/;
const TRACE_NAME = /^[\w.$:-]{1,128}$/;
const MAX_TRACE_ENTRIES = 100;

/** A per-launch token for one session: 32 random bytes, as hex. */
export function newToken(): string {
	return randomBytes(32).toString("hex");
}

/** Key names only, never values, from a relay run with LOKKIT_MCP_TRACE=1. */
export interface TraceKey {
	name: string;
	/** The value looked like a UUID. */
	uuid: boolean;
}
export interface Trace {
	initialize: TraceKey[];
	meta: TraceKey[];
	env: TraceKey[];
}

export interface ChannelHandlers<S> {
	/** The session a token was issued to; undefined once it's unknown or ended. */
	session(token: string): S | undefined;
	call(session: S, tool: string, args: unknown): Promise<ToolResult>;
	trace?(session: S, trace: Trace): void;
}

const refusal = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });

export class Channel<S> {
	readonly #handlers: ChannelHandlers<S>;
	readonly #idleMs: number;
	readonly #sockets = new Set<Socket>();
	#server: Server | undefined;
	#path: string | undefined;

	constructor(handlers: ChannelHandlers<S>, options: { idleMs?: number } = {}) {
		this.#handlers = handlers;
		this.#idleMs = options.idleMs ?? IDLE_MS;
	}

	get path(): string | undefined {
		return this.#path;
	}

	/**
	 * Listens on `path`. Its folder is made 0700; a stale socket left by a crash is removed (one app
	 * instance runs at a time, so it can't be live); anything else at the path is refused.
	 */
	async listen(path: string): Promise<void> {
		if (this.#server) throw new Error("The channel is already listening.");
		if (Buffer.byteLength(path) > MAX_SOCKET_PATH) throw new Error(`The socket path is over ${MAX_SOCKET_PATH} bytes: ${path}`);
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		chmodSync(dirname(path), 0o700);
		const existing = lstatOrNull(path);
		if (existing) {
			if (!existing.isSocket()) throw new Error(`Something other than Lokkit's socket is at ${path}.`);
			unlinkSync(path);
		}
		const server = createServer({ allowHalfOpen: true }, (socket) => this.#connection(socket));
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(path, () => {
				server.off("error", reject);
				resolve();
			});
		});
		chmodSync(path, 0o600);
		server.on("error", (error) => console.error("Lokkit's MCP channel:", error));
		this.#server = server;
		this.#path = path;
	}

	/** Stops listening, ends open connections and removes the socket file. */
	async close(): Promise<void> {
		const server = this.#server;
		const path = this.#path;
		this.#server = undefined;
		this.#path = undefined;
		if (!server) return;
		for (const socket of this.#sockets) socket.destroy();
		this.#sockets.clear();
		await new Promise<void>((resolve) => server.close(() => resolve()));
		if (path && lstatOrNull(path)?.isSocket()) unlinkSync(path);
	}

	#connection(socket: Socket): void {
		socket.on("error", () => {});
		if (this.#sockets.size >= MAX_CONNECTIONS) {
			// Drained, not read, so the client's close is seen and the socket ends.
			socket.resume();
			socket.setTimeout(this.#idleMs, () => socket.destroy());
			socket.end(line(refusal("Lokkit is handling too many calls at once, so nothing was saved. Try again.")));
			return;
		}
		this.#sockets.add(socket);
		socket.on("close", () => this.#sockets.delete(socket));
		socket.setTimeout(this.#idleMs, () => socket.destroy());

		const chunks: Buffer[] = [];
		let size = 0;
		let complete = false;
		const onData = (chunk: Buffer) => {
			const end = chunk.indexOf(0x0a);
			const take = end === -1 ? chunk : chunk.subarray(0, end);
			size += take.length;
			if (size > MAX_LINE_BYTES) {
				stop();
				complete = true;
				socket.end(line(refusal(`The request is over ${MAX_LINE_BYTES} bytes, Lokkit's limit, so nothing was saved.`)));
				return;
			}
			chunks.push(take);
			if (end === -1) return;
			stop();
			complete = true;
			socket.setTimeout(0);
			void this.#answer(Buffer.concat(chunks).toString("utf8")).then((result) => {
				socket.setTimeout(this.#idleMs, () => socket.destroy());
				socket.end(line(result));
			});
		};
		// One request per connection: anything after the line is drained and ignored, so the client's
		// close still ends the socket.
		const stop = () => socket.off("data", onData);
		socket.on("data", onData);
		// The client may close its side once its line is sent; without a whole line there's nothing to answer.
		socket.on("end", () => {
			if (!complete) socket.destroy();
		});
	}

	async #answer(text: string): Promise<ToolResult> {
		let request: unknown;
		try {
			request = JSON.parse(text);
		} catch {
			return refusal("Lokkit couldn't read the request (not JSON), so nothing was saved.");
		}
		const parsed = parseRequest(request);
		if (typeof parsed === "string") return refusal(`Lokkit refused the request: ${parsed}`);
		const session = this.#handlers.session(parsed.token);
		if (session === undefined) return refusal("Lokkit doesn't know this session (it may have ended), so nothing was saved. Start a new session in Lokkit.");
		if (parsed.trace) this.#handlers.trace?.(session, parsed.trace);
		try {
			return await this.#handlers.call(session, parsed.tool, parsed.arguments);
		} catch (error) {
			return refusal(`Lokkit couldn't do that: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
}

interface Request {
	token: string;
	tool: string;
	arguments: unknown;
	trace?: Trace;
}

/** The request, or why it's refused. Exact keys only. */
export function parseRequest(value: unknown): Request | string {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return "it isn't an object.";
	const keys = Object.keys(value);
	const extra = keys.filter((k) => !["v", "token", "tool", "arguments", "trace"].includes(k));
	if (extra.length) return `unknown key ${extra.map((k) => JSON.stringify(k)).join(", ")}.`;
	const { v, token, tool, arguments: args, trace } = value as Record<string, unknown>;
	if (v !== 1) return "unknown protocol version.";
	if (typeof token !== "string" || !TOKEN.test(token)) return "the token is missing or malformed.";
	if (typeof tool !== "string" || !TOOL.test(tool)) return "the tool name is missing or malformed.";
	if (!Object.hasOwn(value, "arguments")) return "arguments are missing.";
	if (trace === undefined) return { token, tool, arguments: args };
	const parsedTrace = parseTrace(trace);
	if (!parsedTrace) return "the trace isn't key names only.";
	return { token, tool, arguments: args, trace: parsedTrace };
}

function parseTrace(value: unknown): Trace | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
	const keys = Object.keys(value).sort().join(",");
	if (keys !== "env,initialize,meta") return undefined;
	const lists = value as Record<string, unknown>;
	const out: Partial<Trace> = {};
	for (const name of ["initialize", "meta", "env"] as const) {
		const list = lists[name];
		if (!Array.isArray(list) || list.length > MAX_TRACE_ENTRIES) return undefined;
		const entries: TraceKey[] = [];
		for (const entry of list) {
			if (typeof entry !== "object" || entry === null || Object.keys(entry).sort().join(",") !== "name,uuid") return undefined;
			const { name: key, uuid } = entry as Record<string, unknown>;
			if (typeof key !== "string" || !TRACE_NAME.test(key) || typeof uuid !== "boolean") return undefined;
			entries.push({ name: key, uuid });
		}
		out[name] = entries;
	}
	return out as Trace;
}

function line(result: ToolResult): string {
	return `${JSON.stringify(result)}\n`;
}

function lstatOrNull(path: string) {
	try {
		return lstatSync(path);
	} catch (error) {
		if ((error as { code?: unknown }).code === "ENOENT") return null;
		throw error;
	}
}

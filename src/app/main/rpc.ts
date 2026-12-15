// The messages between Lokkit's Electron process and its server process (M8a): requests answered by
// id, in both directions, and events in the order they were sent. A Port carries them; today the only
// one is a Node process's IPC channel (processPort), which has no path or name and which no process the
// server starts inherits. Another transport, such as a WebSocket, would be a new Port and its own ADR.
// Standard library only, and no Electron, so both processes and the tests run it under plain Node.

export type Message =
	| { t: "req"; id: number; method: string; params: unknown }
	| { t: "res"; id: number; ok: true; result: unknown }
	| { t: "res"; id: number; ok: false; error: string }
	| { t: "evt"; event: string; payload: unknown };

/** Carries messages between two peers. */
export interface Port {
	/** Sends one message; does nothing once the port has closed. */
	send(message: Message): void;
	onMessage(handler: (message: unknown) => void): void;
	/** Called once, when the other side has gone. */
	onClose(handler: () => void): void;
}

/** What processPort needs: the server's own `process`, or the Electron process's ChildProcess for it. */
interface IpcProcess {
	connected?: boolean;
	send?(message: unknown, callback: (error: Error | null) => void): boolean;
	on(event: "message", listener: (message: unknown) => void): unknown;
	on(event: "disconnect", listener: () => void): unknown;
}

/** A Port over a Node process's IPC channel (stdio entry "ipc"). */
export function processPort(proc: IpcProcess): Port {
	return {
		send(message) {
			if (!proc.connected || !proc.send) return;
			try {
				// The callback takes the error of a send that failed after the channel closed (EPIPE),
				// which would otherwise be emitted as an unhandled 'error'.
				proc.send(message, () => {});
			} catch {
				// Closed between the check and the send: the close handler deals with it.
			}
		},
		onMessage: (handler) => void proc.on("message", handler),
		onClose: (handler) => void proc.on("disconnect", handler),
	};
}

/** A request's answer. A handler that throws, or an unknown method, answers with the error's message. */
export type Handler = (params: unknown) => unknown;

export const PEER_GONE = "The other Lokkit process has gone.";

function isId(value: unknown): value is number {
	return Number.isSafeInteger(value) && (value as number) > 0;
}

/** The message, if it has one of the three shapes; else null. */
function parse(value: unknown): Message | null {
	if (typeof value !== "object" || value === null) return null;
	const m = value as Record<string, unknown>;
	if (m.t === "req" && isId(m.id) && typeof m.method === "string") return { t: "req", id: m.id, method: m.method, params: m.params };
	if (m.t === "res" && isId(m.id) && m.ok === true) return { t: "res", id: m.id, ok: true, result: m.result };
	if (m.t === "res" && isId(m.id) && m.ok === false && typeof m.error === "string") return { t: "res", id: m.id, ok: false, error: m.error };
	if (m.t === "evt" && typeof m.event === "string") return { t: "evt", event: m.event, payload: m.payload };
	return null;
}

/** One side of the protocol: serves its handlers, sends requests and events, and hears the other side's. */
export class Peer {
	readonly #port: Port;
	readonly #handlers = new Map<string, Handler>();
	readonly #listeners = new Map<string, (payload: unknown) => void>();
	readonly #pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
	readonly #closeListeners: (() => void)[] = [];
	#next = 1;
	#closed = false;

	constructor(port: Port) {
		this.#port = port;
		port.onMessage((message) => this.#receive(message));
		port.onClose(() => this.#close());
	}

	get closed(): boolean {
		return this.#closed;
	}

	/** Serves requests for `method`. One handler per method. */
	handle(method: string, handler: Handler): void {
		this.#handlers.set(method, handler);
	}

	/** Hears events named `event`. One listener per event. */
	on(event: string, listener: (payload: unknown) => void): void {
		this.#listeners.set(event, listener);
	}

	/** Called once when the port closes, after every pending request has been rejected. */
	onClose(listener: () => void): void {
		if (this.#closed) queueMicrotask(listener);
		else this.#closeListeners.push(listener);
	}

	/** The other side's answer. Rejects with its error, or with PEER_GONE if the port is or becomes closed. */
	request(method: string, params?: unknown): Promise<unknown> {
		if (this.#closed) return Promise.reject(new Error(PEER_GONE));
		const id = this.#next++;
		return new Promise((resolve, reject) => {
			this.#pending.set(id, { resolve, reject });
			this.#port.send({ t: "req", id, method, params });
		});
	}

	/** Sends an event. Does nothing once closed. */
	emit(event: string, payload?: unknown): void {
		if (!this.#closed) this.#port.send({ t: "evt", event, payload });
	}

	#receive(value: unknown): void {
		const message = parse(value);
		if (!message || this.#closed) return;
		if (message.t === "req") {
			void this.#answer(message.id, message.method, message.params);
		} else if (message.t === "res") {
			const pending = this.#pending.get(message.id);
			if (!pending) return;
			this.#pending.delete(message.id);
			if (message.ok) pending.resolve(message.result);
			else pending.reject(new Error(message.error));
		} else {
			const listener = this.#listeners.get(message.event);
			try {
				listener?.(message.payload);
			} catch (error) {
				console.error(`lokkit: the "${message.event}" event's listener failed: ${text(error)}`);
			}
		}
	}

	async #answer(id: number, method: string, params: unknown): Promise<void> {
		const handler = this.#handlers.get(method);
		let reply: Message;
		try {
			if (!handler) throw new Error(`Unknown method: ${method}`);
			reply = { t: "res", id, ok: true, result: await handler(params) };
		} catch (error) {
			reply = { t: "res", id, ok: false, error: text(error) };
		}
		if (!this.#closed) this.#port.send(reply);
	}

	#close(): void {
		if (this.#closed) return;
		this.#closed = true;
		const gone = new Error(PEER_GONE);
		for (const { reject } of this.#pending.values()) reject(gone);
		this.#pending.clear();
		for (const listener of this.#closeListeners.splice(0)) {
			try {
				listener();
			} catch (error) {
				console.error(`lokkit: a close listener failed: ${text(error)}`);
			}
		}
	}
}

function text(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

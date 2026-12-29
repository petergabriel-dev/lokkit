// Codex through `codex app-server` (ADR-0021): newline-delimited JSON-RPC over stdio, started under
// the data-folder rule (invariant 2, ADR-0022) with full access and approval never. Items become
// chat events through policy.ts's chatEvent (invariant 10). Lokkit answers no request for
// credentials: an auth-token refresh, like any request it doesn't know, gets an error (invariant 6).
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { sentText, userEvent } from "./attachments.ts";
import type { DriverSession, OnServer, OnTurnEnd } from "./claude.ts";
import type { AgentSignIn } from "./signins.ts";
import { checkArgs, codexCommands, COMMAND_REFUSALS, COMMAND_TIMEOUT_MS, commandSpec, type RunningCommand } from "./commands.ts";
import {
	CHAT_LIMITS, chatEvent, childEnv, codexLaunch, codexLogoutCommand, codexSignInLaunch, codexUsageLaunch, sessionPath, summaryLine, usageLimit, usageLimits, USAGE_LIMITS,
	type AgentInput, type ChatEvent, type ModelOption, type QuestionEnd, type SignInInput, type UsageInput, type UsageLimit, type UsageResult,
} from "./policy.ts";

export interface CodexDeps {
	/** Every event, already checked by chatEvent. */
	onEvent(event: ChatEvent): void;
	onServer?: OnServer;
	onTurnEnd?: OnTurnEnd;
	/** Tests start a fake app-server; Lokkit uses node's spawn. */
	spawn?: (command: string, args: string[], options: { cwd: string; env: Record<string, string>; stdio: ["pipe", "pipe", "pipe"]; detached: true }) => ChildProcessWithoutNullStreams;
	/** Lokkit's version, sent as clientInfo. */
	version?: string;
	/** The prefix on the ids this driver numbers itself; random per launch, so two launches' rows never share an id. Tests fix it. */
	launch?: string;
	/**
	 * The processes below a pid, and a way to end some (MF-M7-1). `turn/interrupt` ends Codex's turn
	 * but not a command it is running, so Stop ends what the turn started: the processes below the
	 * app-server that weren't there when the turn began. Its MCP servers, Lokkit's relay among them,
	 * start with the thread, so they're never new. Without it, Stop only interrupts.
	 */
	processes?: { below(pid: number): Promise<number[]>; end(pids: number[]): void };
	/** M11c: how long a command may run before Lokkit stops it. Tests shorten it. */
	commandTimeoutMs?: number;
}

type Json = Record<string, unknown>;
/** A line over this is dropped, never parsed (Section 1). */
export const MAX_LINE_BYTES = 1024 * 1024;
const CLOSE_GRACE_MS = 3000;
const STOPPED_TEXT = "Stopped.";
/** Lokkit's words before the user's answers to an async question (row 71). */
const ANSWERED_TEXT = "The user answered your question in Lokkit:";

const obj = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {});
const str = (value: unknown) => (typeof value === "string" ? value : "");

export function startCodex(input: AgentInput, deps: CodexDeps): DriverSession {
	const launch = codexLaunch(input);
	const emit = (value: unknown) => {
		const event = chatEvent(value);
		if (event) deps.onEvent(event);
	};
	const child = (deps.spawn ?? spawn)(launch.command, launch.args, { cwd: launch.cwd, env: launch.env, stdio: ["pipe", "pipe", "pipe"], detached: true }) as ChildProcessWithoutNullStreams;
	// stderr can carry account details; it's drained, never read.
	child.stderr.resume();

	let nextId = 1;
	const calls = new Map<number, { resolve(value: Json): void; reject(error: Error): void }>();
	/** Pending questions: a requestUserInput (answered through its rpc) or an async one (row 71: answered by the next turn). */
	const questions = new Map<string, { rpc: unknown; items: { id: string; question: string }[]; async?: true }>();
	/** Agent message items that streamed text this turn: their completed text is shown even when they ask. */
	const streamed = new Set<string>();
	/** Lokkit interrupted the turn to deliver an answer (row 71): its end isn't a Stop. */
	let relaying = false;
	/** Messages waiting for the turn's end. `replies` (L19): the questions open when the user sent it, which it ends if it goes next. */
	const held: { text: string; instructions?: string; replies?: readonly string[] }[] = [];
	let threadId: string | undefined;
	/** The thread's model and effort, which a collaboration mode must name (MF-M7-2). */
	let model = "";
	let effort: unknown = null;
	let turns: unknown[] = [];
	let ready = false;
	/** The conversation's choice: sent on every turn/start while there is one (probe P14c). */
	let chosen: { model?: string; effort?: string } = { ...(input.model !== undefined ? { model: input.model } : {}), ...(input.effort !== undefined ? { effort: input.effort } : {}) };
	let models: ModelOption[] | undefined;
	const reportModels = () => models && emit({ type: "models", models, ...chosen });
	let turnActive = false;
	let turnId: string | undefined;
	let stopping = false;
	/** The processes below the app-server when the turn began; undefined if they couldn't be listed. */
	let baseline: Promise<number[] | undefined> = Promise.resolve(undefined);
	/** Tool items started and not yet completed: an interrupted turn may never complete them. */
	const open = new Map<string, Json>();
	let closing = false;
	let ended = false;
	let counter = 0;
	// The handoff (M8b): sent once, before the first message.
	let handoff = input.handoff;
	const prefix = deps.launch ?? randomBytes(4).toString("hex");
	/** M11c: the commands this version runs in this mode, known once initialize answers; none before. */
	let available: string[] = [];
	let command: RunningCommand | undefined;
	/** A command's request is in flight: nothing else starts until it's answered. */
	let commandPending = false;
	const timeoutMs = deps.commandTimeoutMs ?? COMMAND_TIMEOUT_MS;
	const commandRow = (run: RunningCommand, state: "running" | "done" | "stopped" | "failed", error?: string) => {
		// Codex can answer the request and finish the turn in one read, before runCommand resumes: the end
		// then comes first, so "running" goes out with it, once, and never after it.
		if (state === "running" && run.shown) return;
		if (!run.shown) {
			run.shown = true;
			if (state !== "running") emit({ type: "command", id: run.row, name: run.name, state: "running" });
		}
		const detail = run.output.join("\n\n").trim();
		emit({ type: "command", id: run.row, name: run.name, state, ...(detail ? { detail } : {}), ...(error ? { error } : {}) });
	};

	const status = (value: "starting" | "idle" | "working" | "waiting") => !ended && emit({ type: "status", status: value });
	const write = (message: Json) => {
		if (!ended && child.stdin.writable) child.stdin.write(`${JSON.stringify(message)}\n`);
	};
	const request = (method: string, params?: Json) =>
		new Promise<Json>((resolve, reject) => {
			const id = nextId++;
			calls.set(id, { resolve, reject });
			write({ id, method, params });
		});
	const notice = (level: "info" | "error", text: string) => emit({ type: "notice", id: `${prefix}-notice-${++counter}`, level, text });
	const settled = (id: string, how: QuestionEnd, answers?: Record<string, string>) => emit({ type: "settled", id, how, ...(answers ? { answers } : {}) });
	/**
	 * Ends the pending questions with no answer: a requestUserInput gets none; an async one has no request to answer,
	 * and with `keepAsync` stays. `replies` are those a user's message, going to Codex now, stands in for (L19).
	 */
	const withdraw = (how: "stopped" | "withdrawn", { keepAsync = false, replies = [] }: { keepAsync?: boolean; replies?: readonly string[] } = {}) => {
		for (const [id, q] of questions) {
			if (q.async && keepAsync) continue;
			if (!q.async) write({ id: q.rpc, result: { answers: {} } });
			questions.delete(id);
			settled(id, replies.includes(id) ? "chat" : how);
		}
	};

	/** Ends the running turn, for Stop and for a command past its limit: the interrupt, then what the turn started that outlives it (traps.md). */
	const stopTurn = async () => {
		stopping = true;
		withdraw("stopped");
		if (turnId) await request("turn/interrupt", { threadId, turnId }).catch(() => {});
		const pid = child.pid;
		const before = await baseline;
		if (pid === undefined || before === undefined || !deps.processes) return;
		const known = new Set(before);
		const now = await deps.processes.below(pid).catch(() => []);
		deps.processes.end(now.filter((p) => !known.has(p)));
	};

	/**
	 * `instructions` replace the thread's developer instructions from this turn on, resume included:
	 * the turn carries them as the `plan` collaboration mode (MF-M7-2). The `default` mode ignores them.
	 */
	const startTurn = (text: string, instructions?: string) => {
		turnActive = true;
		turnId = undefined;
		const pid = child.pid;
		baseline = pid !== undefined && deps.processes ? deps.processes.below(pid).catch(() => undefined) : Promise.resolve(undefined);
		status("working");
		// The baseline is taken before the turn starts, so nothing the turn runs is in it.
		const turnModel = chosen.model ?? model;
		const turnEffort = chosen.effort ?? effort;
		void baseline.then(() => request("turn/start", {
			threadId,
			input: [{ type: "text", text }],
			...(chosen.model !== undefined ? { model: chosen.model } : {}),
			...(chosen.effort !== undefined ? { effort: chosen.effort } : {}),
			// The Plan turn names the same model and effort as every other turn.
			...(instructions !== undefined && turnModel ? { collaborationMode: { mode: "plan", settings: { model: turnModel, reasoning_effort: turnEffort, developer_instructions: instructions } } } : {}),
		})).then(
			(result) => {
				const known = turnId;
				turnId ??= str(obj(result.turn).id) || undefined;
				interruptLate(known);
			},
			(error: Error) => {
				notice("error", `Codex didn't start the turn: ${error.message}`);
				endTurn();
			},
		);
	};
	/** A Stop or a command's time limit that came before the turn had an id interrupts it once the id arrives. */
	const interruptLate = (known: string | undefined) => {
		if (stopping && turnActive && known === undefined && turnId !== undefined) void request("turn/interrupt", { threadId, turnId }).catch(() => {});
	};
	const endTurn = () => {
		turnActive = false;
		turnId = undefined;
		stopping = false;
		relaying = false;
		streamed.clear();
		deps.onTurnEnd?.();
		const next = held.shift();
		if (next !== undefined) startTurn(next.text, next.instructions);
		// L20: the turn is over and its question isn't: still waiting for the user, but holding nothing of a turn's.
		else if (questions.size > 0) emit({ type: "status", status: "waiting", turnEnded: true });
		else status("idle");
	};

	const onNotification = (method: string, params: Json) => {
		// Before the thread's own id is known: its servers start while it opens.
		if (method === "mcpServer/startupStatus/updated") {
			// A server that wants a sign-in reads as failed. An expired one has a reason of its own; one that never had any
			// says so only in words (probed 2026-12-28 on 0.179.0). Other words would read as a server that didn't start.
			const signIn = params.failureReason === "reauthenticationRequired" || / MCP server is not logged in\. /.test(str(params.error));
			if (params.status === "ready" || params.status === "failed") deps.onServer?.(str(params.name), params.status === "failed" && signIn ? "signIn" : params.status);
			return;
		}
		if (params.threadId !== undefined && params.threadId !== threadId) return;
		switch (method) {
			case "turn/started": {
				const known = turnId;
				turnId = str(obj(params.turn).id) || turnId;
				interruptLate(known);
				return;
			}
			case "item/agentMessage/delta":
				streamed.add(str(params.itemId));
				emit({ type: "delta", id: str(params.itemId), text: str(params.delta) });
				return;
			case "item/started":
			case "item/completed": {
				const item = obj(params.item);
				// Row 71: Codex asks through `request_user_input_async`, then sleeps. Its question becomes a card.
				const card = method === "item/completed" ? asyncCard(item, `${prefix}-ask-${counter + 1}`) : null;
				if (card) {
					counter++;
					if (streamed.has(str(item.id))) for (const event of itemEvents(item, true, false, launch.cwd)) emit(event);
					questions.set(card.id, { rpc: undefined, items: card.questions.map((q) => ({ id: "", question: q.question })), async: true });
					deps.onEvent(card);
					return status("waiting");
				}
				const events = itemEvents(item, method === "item/completed", false, launch.cwd);
				if (method === "item/completed") open.delete(str(item.id));
				else if (events.some((e) => obj(e).type === "tool")) open.set(str(item.id), item);
				for (const event of events) emit(event);
				return;
			}
			case "error":
				if (params.willRetry !== true) notice("error", str(obj(params.error).message) || "Codex reported an error.");
				return;
			case "turn/completed": {
				const turn = obj(params.turn);
				// A tool the turn left open didn't finish: its row reads failed, not running.
				for (const item of open.values()) for (const event of itemEvents({ ...item, status: "failed" }, true, false, launch.cwd)) emit(event);
				open.clear();
				if (command) {
					// M11c: the command's end is its row's: done, stopped (the user's Stop), or failed with why.
					const run = command;
					command = undefined;
					clearTimeout(run.timer);
					if (run.timedOut) commandRow(run, "failed", COMMAND_REFUSALS.timedOut(run.name, Math.round(timeoutMs / 60_000)));
					else if (turn.status === "interrupted") commandRow(run, "stopped");
					else if (turn.status === "failed") commandRow(run, "failed", str(obj(turn.error).message) || `/${run.name} failed.`);
					else commandRow(run, "done");
					withdraw("withdrawn");
					endTurn();
					return;
				}
				// Lokkit's own interrupt, to deliver an answer, isn't a Stop (rows 75 and 77); the user's Stop still is.
				if (turn.status === "interrupted" && !(relaying && !stopping)) notice("info", STOPPED_TEXT);
				else if (turn.status === "failed") notice("error", str(obj(turn.error).message) || "Codex's turn failed.");
				// L20: Codex can ask and then finish its turn: an async question stays the user's to answer, and the
				// answer starts the next turn. It's withdrawn when the turn was stopped or failed, or when a message
				// the user sent since goes next. A requestUserInput belongs to its turn, so it always is.
				withdraw("withdrawn", { keepAsync: turn.status === "completed" && held.length === 0, replies: held[0]?.replies });
				endTurn();
				return;
			}
		}
	};

	const onRequest = (rpc: unknown, method: string, params: Json) => {
		switch (method) {
			case "item/commandExecution/requestApproval":
			case "item/fileChange/requestApproval":
				notice("info", "Codex asked for approval; Lokkit doesn't approve actions one by one, so it was declined.");
				return write({ id: rpc, result: { decision: "decline" } });
			case "execCommandApproval":
			case "applyPatchApproval":
				notice("info", "Codex asked for approval; Lokkit doesn't approve actions one by one, so it was declined.");
				return write({ id: rpc, result: { decision: "denied" } });
			case "mcpServer/elicitation/request":
				notice("info", "An MCP server asked for input; Lokkit declined it.");
				return write({ id: rpc, result: { action: "decline" } });
			case "item/tool/requestUserInput": {
				const asked = Array.isArray(params.questions) ? params.questions.map(obj) : [];
				// A secret answer would be a credential passing through Lokkit (invariant 6).
				if (asked.length === 0 || asked.some((q) => q.isSecret === true)) {
					notice("info", "Codex asked for input Lokkit can't relay, so it was declined.");
					return write({ id: rpc, result: { answers: {} } });
				}
				const id = `${prefix}-ask-${++counter}`;
				const items = asked.map((q) => ({ id: str(q.id), question: str(q.question) }));
				questions.set(id, { rpc, items });
				const card = asked.map((q) => ({ question: str(q.question), header: str(q.header), multiSelect: false, options: Array.isArray(q.options) ? q.options : [] }));
				const event = chatEvent({ type: "question", id, questions: card });
				if (!event) {
					questions.delete(id);
					notice("info", "Codex asked a question Lokkit can't show, so it was declined.");
					return write({ id: rpc, result: { answers: {} } });
				}
				deps.onEvent(event);
				return status("waiting");
			}
			default:
				return write({ id: rpc, error: { code: -32601, message: `Lokkit doesn't handle ${method}` } });
		}
	};

	// One JSON message per line; a line that isn't JSON is dropped.
	readLines(child.stdout, (line) => {
		let message: Json;
		try {
			message = obj(JSON.parse(line));
		} catch {
			return;
		}
		try {
			const method = message.method;
			if (typeof method === "string" && message.id !== undefined) onRequest(message.id, method, obj(message.params));
			else if (typeof method === "string") onNotification(method, obj(message.params));
			else if (typeof message.id === "number") {
				const call = calls.get(message.id);
				calls.delete(message.id);
				if (message.error !== undefined) call?.reject(new Error(str(obj(message.error).message) || "error"));
				else call?.resolve(obj(message.result));
			}
		} catch {
			// A malformed message is dropped, never allowed to end the session (invariant 10).
		}
	});

	let finish!: () => void;
	const exited = new Promise<void>((resolve) => (finish = resolve));
	const end = (error?: string) => {
		if (ended) return;
		if (command) {
			clearTimeout(command.timer);
			commandRow(command, "failed", COMMAND_REFUSALS.ended_during);
			command = undefined;
		}
		for (const id of questions.keys()) settled(id, "withdrawn");
		questions.clear();
		for (const call of calls.values()) call.reject(new Error("Codex stopped"));
		calls.clear();
		emit(error === undefined ? { type: "status", status: "ended" } : { type: "status", status: "error", error });
		ended = true;
	};
	child.on("error", (error) => {
		end(`Lokkit couldn't start Codex: ${error.message}`);
		finish();
	});
	child.on("exit", (code, signal) => {
		end(closing || code === 0 ? undefined : `Codex stopped (${signal ?? `exit code ${code}`}).`);
		finish();
	});

	status("starting");
	// Settles once the thread is open, or failed to open: history() waits for it.
	const opened = (async () => {
		try {
			const init = await request("initialize", { clientInfo: { name: "lokkit", version: deps.version ?? "0.0.0" }, capabilities: { experimentalApi: true } });
			// M11c: the app-server has no command listing; its version says which verified requests it has.
			available = codexCommands(str(init.userAgent), input.mode);
			write({ method: "initialized" });
			const result = await request(launch.method, launch.params);
			const thread = obj(result.thread);
			threadId = str(thread.id);
			model = str(result.model);
			effort = typeof result.reasoningEffort === "string" ? result.reasoningEffort : null;
			turns = Array.isArray(thread.turns) ? thread.turns : [];
			emit({ type: "conversation", id: threadId });
			// The models Codex offers (probe P13), hidden ones left out. No list: the picker stays off.
			try {
				const listed = await request("model/list", {});
				const data = Array.isArray(listed.data) ? listed.data.map(obj) : [];
				models = data.filter((m) => m.hidden !== true).map((m) => ({
					id: str(m.id), label: str(m.displayName),
					efforts: (Array.isArray(m.supportedReasoningEfforts) ? m.supportedReasoningEfforts : []).map((e) => str(obj(e).reasoningEffort)),
				}));
				reportModels();
			} catch {
				// An older Codex without model/list.
			}
			ready = true;
			const next = held.shift();
			if (next !== undefined) startTurn(next.text, next.instructions);
			else status("idle");
		} catch (error) {
			if (ended) return;
			end(`Codex didn't open the thread: ${error instanceof Error ? error.message : String(error)}`);
			child.kill("SIGTERM");
		}
	})();

	return {
		get pid() {
			return child.pid;
		},
		get exitCode() {
			return child.exitCode;
		},
		ready: opened,
		retryServers() {
			// Codex reads its settings again and starts what isn't running; the running ones stay (probed 2026-12-28).
			void request("config/mcpServer/reload").catch(() => {});
		},
		async commands() {
			await opened;
			return ended ? [] : available;
		},
		async runCommand(id, values) {
			await opened;
			if (ended) return { ok: false, error: COMMAND_REFUSALS.ended };
			if (!ready || turnActive || commandPending || held.length > 0) return { ok: false, error: COMMAND_REFUSALS.busy("Codex") };
			const spec = commandSpec("codex", id);
			if (!spec || !available.includes(id)) return { ok: false, error: COMMAND_REFUSALS.unsupported("Codex") };
			const checked = checkArgs(spec, values);
			if (!checked.ok) return { ok: false, error: `${checked.error} Nothing ran.` };
			// Each maps to its own app-server request (CHECKLIST, "The inventory"); none is a turn/start with text.
			const [method, params]: [string, Json] = spec.name === "compact"
				? ["thread/compact/start", { threadId }]
				: ["review/start", { threadId, target: { type: "uncommittedChanges" } }];
			const run: RunningCommand = { row: `${prefix}-command-${++counter}`, name: spec.name, output: [], timer: undefined, timedOut: false };
			commandPending = true;
			// The turn is Codex's from the request on: messages sent meanwhile wait for its end.
			turnActive = true;
			turnId = undefined;
			command = run;
			const pid = child.pid;
			// As for a turn: what the command's turn starts is what Stop may end, so the baseline comes first.
			baseline = pid !== undefined && deps.processes ? deps.processes.below(pid).catch(() => undefined) : Promise.resolve(undefined);
			status("working");
			try {
				await baseline;
				// Stop takes the id from turn/started: review/start's own turn.id isn't the one turn/interrupt needs (R4).
				await request(method, params);
			} catch (error) {
				commandPending = false;
				if (command === run) command = undefined;
				if (!ended) {
					turnActive = false;
					endTurn();
				}
				return { ok: false, error: `Codex refused /${spec.name}: ${error instanceof Error ? error.message : String(error)}. Nothing ran.` };
			}
			commandPending = false;
			if (command !== run) return { ok: true };
			commandRow(run, "running");
			run.timer = setTimeout(() => {
				if (command !== run) return;
				run.timedOut = true;
				void stopTurn().catch(() => {});
			}, timeoutMs);
			return { ok: true };
		},
		send(text, instructions, extras) {
			if (ended) return;
			const replies = extras?.fixed ? [] : [...questions.keys()];
			const waits = !ready || turnActive;
			// The user wrote instead of answering a question its turn left open (L20): Codex gets the message in the answer's
			// place. Settled before the message shows, which so never reads as waiting behind it (L35).
			if (!waits) withdraw("withdrawn", { replies });
			emit(userEvent(`${prefix}-user-${++counter}`, text, extras));
			// A fresh session's first message carries the record of the conversation so far (M8b); the row shows the user's text only.
			// M11a: Codex gets the attachments as the note's paths; its input stays one text item, no image.
			const sent = sentText(handoff, text, extras);
			handoff = undefined;
			if (waits) held.push({ text: sent, instructions, replies });
			else startTurn(sent, instructions);
		},
		async stop() {
			// L20: no turn runs; Stop withdraws the question one left open.
			if (!turnActive && !ended && questions.size > 0) {
				withdraw("stopped");
				notice("info", STOPPED_TEXT);
				status("idle");
				return;
			}
			// After the time limit's own stop, the user's Stop still tries again: the turn may not have ended.
			if (!turnActive || ended || (stopping && !command?.timedOut)) return;
			await stopTurn();
		},
		answer(id, answers) {
			const q = questions.get(id);
			if (!q) return false;
			if (q.async) {
				// Row 71: Codex sleeps until the turn ends, so Lokkit ends it and sends the answer as the next turn.
				const lines = q.items.filter((item) => answers[item.question] !== undefined).map((item) => `${item.question}\nAnswer: ${answers[item.question]}`);
				if (lines.length === 0) return false;
				questions.delete(id);
				settled(id, "answered", answers);
				const text = [ANSWERED_TEXT, ...lines].join("\n\n");
				// L20: the turn that asked is over: the answer starts the next one.
				if (!turnActive) {
					startTurn(text);
					return true;
				}
				held.unshift({ text });
				if (questions.size === 0) status("working");
				// No turn id yet: the answer waits for the turn's own end. A failed interrupt: the same.
				if (turnId && !stopping) {
					relaying = true;
					void request("turn/interrupt", { threadId, turnId }).catch(() => (relaying = false));
				}
				return true;
			}
			questions.delete(id);
			settled(id, "answered", answers);
			const result = Object.fromEntries(q.items.filter((item) => answers[item.question] !== undefined).map((item) => [item.id, { answers: [answers[item.question]] }]));
			write({ id: q.rpc, result: { answers: result } });
			if (questions.size === 0) status("working");
			return true;
		},
		async setModel(next, level) {
			// From the next turn/start, which carries both (probe P14b).
			chosen = { model: next, ...(level !== undefined ? { effort: level } : {}) };
			reportModels();
		},
		async history() {
			await opened;
			const events: ChatEvent[] = [];
			for (const turn of turns) {
				const items = obj(turn).items;
				for (const item of Array.isArray(items) ? items.map(obj) : []) {
					try {
						for (const value of itemEvents(item, true, true, launch.cwd)) {
							const event = chatEvent(value);
							if (event) events.push(event);
						}
					} catch {
						// Dropped, as in a live session.
					}
				}
			}
			return events;
		},
		async close() {
			if (!ended) {
				closing = true;
				child.stdin.end();
				const timer = setTimeout(() => child.kill("SIGKILL"), CLOSE_GRACE_MS);
				await exited;
				clearTimeout(timer);
			}
			await exited;
		},
		exited,
	};
}

/** Calls `onLine` with each line of the app-server's stdout; one over MAX_LINE_BYTES is dropped. */
function readLines(stdout: ChildProcessWithoutNullStreams["stdout"], onLine: (line: string) => void): void {
	let buffer: Buffer[] = [];
	let size = 0;
	let dropping = false;
	stdout.on("data", (chunk: Buffer) => {
		let start = 0;
		for (let i = chunk.indexOf(10); i !== -1; i = chunk.indexOf(10, start)) {
			const part = chunk.subarray(start, i);
			if (!dropping && size + part.length <= MAX_LINE_BYTES) onLine(Buffer.concat([...buffer, part]).toString("utf8"));
			buffer = [];
			size = 0;
			dropping = false;
			start = i + 1;
		}
		const rest = chunk.subarray(start);
		if (dropping || size + rest.length > MAX_LINE_BYTES) {
			dropping = true;
			buffer = [];
			size = 0;
		} else if (rest.length) {
			buffer.push(rest);
			size += rest.length;
		}
	});
}

/** What both agents' usage reads take: tests inject the time limit. */
export interface UsageDeps {
	/** Lokkit is quitting: the read ends now. */
	signal?: AbortSignal;
	timeoutMs?: number;
}

/** Runs one usage read of the agent called `name`. */
export function readUsage(name: string, read: () => Promise<UsageLimit[]>, end: () => ChildProcess | undefined, { signal, timeoutMs = USAGE_LIMITS.timeoutMs }: UsageDeps): Promise<UsageResult> {
	return shortRead(`Lokkit couldn't read ${name}'s limits.`, async () => ({ ok: true as const, limits: await read(), at: new Date().toISOString() }), end, { signal, timeoutMs });
}

/**
 * Runs one short read of an agent: its answer, or `error` when it throws, takes over `timeoutMs` or is aborted. It
 * never rejects, and the read's process group has ended when it answers. The error is Lokkit's own words: a
 * provider's can name the account (invariant 6). `end` lets go of the read and gives its process, if one started.
 */
export async function shortRead<T>(error: string, read: () => Promise<T>, end: () => ChildProcess | undefined, { signal, timeoutMs }: { signal?: AbortSignal; timeoutMs: number }): Promise<T | { ok: false; error: string }> {
	let timer: NodeJS.Timeout | undefined;
	let stop: (() => void) | undefined;
	let result: T | { ok: false; error: string };
	try {
		signal?.throwIfAborted();
		const cut = new Promise<never>((_, reject) => {
			stop = () => reject(new Error("stopped"));
			timer = setTimeout(stop, timeoutMs);
			signal?.addEventListener("abort", stop, { once: true });
		});
		result = await Promise.race([read(), cut]);
	} catch {
		result = { ok: false, error };
	}
	clearTimeout(timer);
	if (stop) signal?.removeEventListener("abort", stop);
	await endGroup(end());
	return result;
}

/** Ends a process and its group: SIGTERM, then SIGKILL after 3 s, and for whatever it left. Resolves once they have ended. */
export async function endGroup(child: ChildProcess | undefined): Promise<void> {
	const group = child?.pid;
	// Never 0 or 1: Lokkit's own group, and every process the user owns.
	if (!child || group === undefined || group <= 1) return;
	/** False once nothing in the group runs. */
	const signal = (name: NodeJS.Signals): boolean => {
		try {
			return process.kill(-group, name);
		} catch {
			return false;
		}
	};
	if (child.exitCode === null && child.signalCode === null) {
		await new Promise<void>((resolve) => {
			const timer = setTimeout(() => signal("SIGKILL"), CLOSE_GRACE_MS);
			child.once("exit", () => {
				clearTimeout(timer);
				resolve();
			});
			signal("SIGTERM");
		});
	}
	// What it left dies a moment after the signal; at most a second, so a read always answers.
	for (let i = 0; i < 100 && signal("SIGKILL"); i++) await new Promise((resolve) => setTimeout(resolve, 10));
}

/** Codex's plan limits, from an app-server that opens no thread and ends with the answer. */
export function readCodexUsage(input: UsageInput, deps: UsageDeps & Pick<CodexDeps, "spawn" | "version"> = {}): Promise<UsageResult> {
	let child: ChildProcessWithoutNullStreams | undefined;
	const read = () => new Promise<UsageLimit[]>((resolve, reject) => {
		const { command, args, cwd, env } = codexUsageLaunch(input);
		const server = (deps.spawn ?? spawn)(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true }) as ChildProcessWithoutNullStreams;
		child = server;
		server.on("error", reject);
		server.on("exit", () => reject(new Error("Codex stopped")));
		server.stdin.on("error", reject);
		// stderr can carry account details; it's drained, never read.
		server.stderr.resume();
		const write = (message: Json) => server.stdin.write(`${JSON.stringify(message)}\n`);
		readLines(server.stdout, (line) => {
			let message: Json;
			try {
				message = obj(JSON.parse(line));
			} catch {
				return;
			}
			if (typeof message.method === "string") {
				if (message.id !== undefined) write({ id: message.id, error: { code: -32601, message: `Lokkit doesn't handle ${message.method}` } });
			} else if (message.id === 1) {
				if (message.error !== undefined) return reject(new Error("Codex refused initialize"));
				write({ method: "initialized" });
				write({ id: 2, method: "account/rateLimits/read", params: { excludeResetCreditDetails: true } });
			} else if (message.id === 2) {
				// On an API key Codex refuses with this message (0.179.0): there is no plan, so no limits.
				if (str(obj(message.error).message).startsWith("chatgpt authentication required")) return resolve([]);
				const limits = message.error === undefined ? codexLimits(message.result) : null;
				if (limits) resolve(limits);
				else reject(new Error("Codex gave no limits"));
			}
		});
		// Codex answers nothing before initialize.
		write({ id: 1, method: "initialize", params: { clientInfo: { name: "lokkit", version: deps.version ?? "0.0.0" } } });
	});
	return readUsage("Codex", read, () => child, deps);
}

/**
 * One sign-in to a web server through `codex app-server` (settings README §9): a thread that is never saved, with that
 * server only. Codex listens on this Mac for the browser's answer and keeps the result itself, so the process must live
 * until `done` settles.
 */
export function codexSignIn(input: SignInInput, deps: Pick<CodexDeps, "spawn" | "version"> & { everyMs?: number } = {}): AgentSignIn {
	const children: ChildProcess[] = [];
	const heard: { completed?: (params: Json) => void } = {};
	const run = (command: string, args: string[]) => {
		const child = (deps.spawn ?? spawn)(command, args, { cwd: input.cwd, env: childEnv(input.env), stdio: ["pipe", "pipe", "pipe"], detached: true }) as ChildProcessWithoutNullStreams;
		children.push(child);
		// Either can carry an address or an account; what isn't read is dropped.
		child.stderr.resume();
		return child;
	};
	let opened: Promise<{ ask(method: string, params: Json): Promise<Json>; threadId: string; failed: Promise<never> }> | undefined;
	const open = () => opened ??= (async () => {
		const { command, args, params } = codexSignInLaunch(input);
		const server = run(command, args);
		const failed = Promise.withResolvers<never>();
		failed.promise.catch(() => {});
		server.once("error", failed.reject);
		server.once("exit", () => failed.reject(new Error("Codex stopped")));
		server.stdin.on("error", failed.reject);
		const write = (message: Json) => server.stdin.write(`${JSON.stringify(message)}\n`);
		const waiting = new Map<number, PromiseWithResolvers<Json>>();
		readLines(server.stdout, (line) => {
			let message: Json;
			try {
				message = obj(JSON.parse(line));
			} catch {
				return;
			}
			if (typeof message.method === "string") {
				if (message.id !== undefined) write({ id: message.id, error: { code: -32601, message: `Lokkit doesn't handle ${message.method}` } });
				else if (message.method === "mcpServer/oauthLogin/completed" && obj(message.params).name === input.name) heard.completed?.(obj(message.params));
				return;
			}
			const answer = waiting.get(message.id as number);
			waiting.delete(message.id as number);
			if (message.error === undefined) answer?.resolve(obj(message.result));
			else answer?.reject(new Error(str(obj(message.error).message)));
		});
		let next = 0;
		const ask = (method: string, asked: Json) => {
			const answer = Promise.withResolvers<Json>();
			waiting.set(++next, answer);
			write({ id: next, method, params: asked });
			return Promise.race([answer.promise, failed.promise]);
		};
		await ask("initialize", { clientInfo: { name: "lokkit", version: deps.version ?? "0.0.0" } });
		write({ method: "initialized" });
		return { ask, threadId: str(obj((await ask("thread/start", params)).thread).id), failed: failed.promise };
	})();
	const state = async (): Promise<"none" | "needed" | "signedIn"> => {
		const { ask, threadId } = await open();
		for (;;) {
			const { data } = await ask("mcpServerStatus/list", { threadId, serverName: input.name, detail: "toolsAndAuthOnly" });
			const { authStatus, runtimeStatus } = obj((Array.isArray(data) ? data : []).find((s) => obj(s).name === input.name));
			if (runtimeStatus === "starting" || runtimeStatus === "notStarted") await delay(deps.everyMs ?? 200);
			// A sign-in that ran out is still kept, and still reads as one.
			else if (authStatus === "notLoggedIn" || runtimeStatus === "authenticationRequired") return "needed";
			else if (authStatus === "oAuth") return "signedIn";
			else if (authStatus === "unsupported" || authStatus === "bearerToken") return "none";
			else throw new Error("Codex couldn't check this server.");
		}
	};
	return {
		state,
		async start() {
			const { ask, threadId, failed } = await open();
			if (await state() === "signedIn") return { done: Promise.resolve() };
			const completed = Promise.withResolvers<void>();
			heard.completed = ({ success, error }) => (success === true ? completed.resolve() : completed.reject(new Error(str(error))));
			const { authorizationUrl } = await ask("mcpServer/oauth/login", { name: input.name, threadId });
			return { address: str(authorizationUrl), done: Promise.race([completed.promise, failed]) };
		},
		async out() {
			const { command, args } = codexLogoutCommand(input);
			const child = run(command, args);
			child.stdout.resume();
			const code = await new Promise((resolve, reject) => {
				child.once("error", reject);
				child.once("exit", resolve);
			});
			if (code !== 0) throw new Error(`Codex's sign-out ended with code ${String(code)}.`);
		},
		async end() {
			await Promise.all(children.map(endGroup));
		},
	};
}

/** Codex's answer as limits: the `codex` bucket's first, then the others' under their names. Null when it isn't one. */
export function codexLimits(answer: unknown): UsageLimit[] | null {
	const { rateLimits, rateLimitsByLimitId } = obj(answer);
	if (typeof rateLimits !== "object" || rateLimits === null) return null;
	const buckets = Object.entries(obj(rateLimitsByLimitId));
	const main = buckets.find(([id]) => id === "codex")?.[1] ?? rateLimits;
	const windows = (bucket: Json, name?: string) => [bucket.primary, bucket.secondary].map(obj).map((w) => {
		// Named by its length: which of the two is the 5-hour one isn't fixed.
		const [window, length] = windowName(w.windowDurationMins);
		return usageLimit(window, length, w.usedPercent, w.resetsAt, name);
	});
	return usageLimits([...windows(obj(main)), ...buckets.filter(([id]) => id !== "codex").flatMap(([id, bucket]) => windows(obj(bucket), str(obj(bucket).limitName) || id))]);
}

function windowName(minutes: unknown): [UsageLimit["window"], string] {
	if (minutes === 300) return ["5h", "5 hours"];
	if (minutes === 10_080) return ["weekly", "Weekly"];
	if (typeof minutes !== "number" || !(minutes > 0)) return ["other", "Limit"];
	const [size, unit] = minutes % 1440 === 0 ? [1440, "day"] : minutes % 60 === 0 ? [60, "hour"] : [1, "minute"];
	return ["other", `${minutes / size} ${unit}${minutes === size ? "" : "s"}`];
}

/**
 * Row 71: a live agent message carrying Codex 0.175's async questions (`request_user_input_async`:
 * `delivery: "async"`, `questions: [{ title, options: string[] }]`) as a question card, checked by
 * chatEvent. Null when it isn't one, or doesn't fit a card whole: then it stays text (itemEvents).
 */
export function asyncCard(item: Json, id: string): Extract<ChatEvent, { type: "question" }> | null {
	if (item.type !== "agentMessage" || item.delivery !== "async" || !Array.isArray(item.questions)) return null;
	const asked = item.questions.map(obj);
	if (asked.length === 0 || asked.length > CHAT_LIMITS.questions) return null;
	const fits = (q: Json) =>
		q.isSecret !== true && str(q.title) !== "" && Array.isArray(q.options) && q.options.length > 0 && q.options.length <= CHAT_LIMITS.options && q.options.every((o) => str(o) !== "");
	if (!asked.every(fits)) return null;
	const event = chatEvent({ type: "question", id, questions: asked.map((q) => ({ question: str(q.title), header: "", multiSelect: false, options: (q.options as string[]).map((label) => ({ label, description: "" })) })) });
	return event?.type === "question" ? event : null;
}

/**
 * The script inside Codex's shell wrapper (D11), e.g. `/bin/zsh -lc 'npm test'` → `npm test`. Only an exact match is
 * unwrapped: a POSIX split into exactly three words, an absolute path ending in sh, bash or zsh, then `-lc` or `-c`,
 * then a script of adjacent single-quoted, double-quoted or plain chunks. A wrong unwrap would change what the user
 * pastes into a terminal, so anything else (an unescaped `$` or backtick in double quotes, an unbalanced quote, any
 * other unquoted character, another word count) keeps the command as sent.
 */
export function unwrapShell(command: string): string {
	const words: string[] = [];
	let word: string | undefined;
	for (let i = 0; i < command.length; ) {
		const c = command[i]!;
		if (c === " " || c === "\t") {
			if (word !== undefined) words.push(word);
			word = undefined;
			i++;
		} else if (c === "'") {
			const end = command.indexOf("'", i + 1);
			if (end === -1) return command;
			word = (word ?? "") + command.slice(i + 1, end);
			i = end + 1;
		} else if (c === '"') {
			let text = "";
			for (i++; ; i++) {
				if (i >= command.length) return command;
				const d = command[i]!;
				if (d === '"') break;
				if (d === "$" || d === "`") return command;
				if (d === "\\" && i + 1 < command.length && '\\"$`\n'.includes(command[i + 1]!)) {
					if (command[i + 1] !== "\n") text += command[i + 1];
					i++;
				} else text += d;
			}
			word = (word ?? "") + text;
			i++;
		} else if (/[A-Za-z0-9_@%+=:,./-]/.test(c)) {
			word = (word ?? "") + c;
			i++;
		} else return command;
	}
	if (word !== undefined) words.push(word);
	const [shell, flag, script] = words;
	return words.length === 3 && /^\/(?:.*\/)?(?:sh|bash|zsh)$/.test(shell!) && (flag === "-lc" || flag === "-c") && script ? script : command;
}

/** Codex's add and delete send the plain content (A2): it becomes one hunk with signs; an update is sent as it is. */
function changeDiff(change: Json): string {
	const diff = str(change.diff);
	const kind = str(obj(change.kind).type);
	if ((kind !== "add" && kind !== "delete") || diff === "" || /^@@/m.test(diff)) return diff;
	const lines = (diff.endsWith("\n") ? diff.slice(0, -1) : diff).split("\n");
	return kind === "add"
		? [`@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join("\n")
		: [`@@ -1,${lines.length} +0,0 @@`, ...lines.map((l) => `-${l}`)].join("\n");
}

/** One thread item as raw chat events: agent text, a tool row, or, when replaying, the user's message. Paths are shown from `cwd` (D10). */
export function itemEvents(item: Json, completed: boolean, replay = false, cwd = ""): unknown[] {
	const id = str(item.id);
	const state = !completed || item.status === "inProgress" ? "running" : item.status === "failed" || item.status === "declined" ? "failed" : "ok";
	const tool = (name: string, summary: string, extra: Json = {}) => [{ type: "tool", id, name, summary: summary || name, state, ...extra }];
	switch (item.type) {
		case "userMessage": {
			if (!replay) return [];
			const content = Array.isArray(item.content) ? item.content.map(obj) : [];
			return [{ type: "user", id, text: content.filter((c) => c.type === "text").map((c) => str(c.text)).join("\n") }];
		}
		case "agentMessage": {
			if (!completed) return [];
			// Codex can ask asynchronously, then wait (task 3, P7): its questions show as text.
			const asked = Array.isArray(item.questions) ? item.questions.map(obj) : [];
			const lines = asked.map((q) => `- ${str(q.title)}${Array.isArray(q.options) && q.options.length ? ` (${q.options.map(str).join(", ")})` : ""}`);
			return [{ type: "text", id, text: [str(item.text), ...(lines.length ? [lines.join("\n")] : [])].filter(Boolean).join("\n\n") }];
		}
		case "commandExecution": {
			const exit = item.exitCode;
			const failed = completed && typeof exit === "number" && exit !== 0;
			const text = unwrapShell(str(item.command));
			const extra = { ...(str(item.aggregatedOutput) ? { detail: str(item.aggregatedOutput) } : {}), ...(summaryLine(text) !== text ? { command: text } : {}) };
			return [{ ...tool("Shell", text, extra)[0] as Json, ...(failed ? { state: "failed" } : {}) }];
		}
		case "fileChange": {
			const changes = Array.isArray(item.changes) ? item.changes.map(obj) : [];
			const diff = changes.map((c) => `--- ${sessionPath(str(c.path), cwd)}\n${changeDiff(c)}`).join("\n");
			return tool("Edit", changes.map((c) => sessionPath(str(c.path), cwd)).join(", "), diff ? { diff } : {});
		}
		case "mcpToolCall": {
			const error = str(obj(item.error).message);
			const content = obj(item.result).content;
			const output = Array.isArray(content) ? content.map(obj).map((c) => str(c.text)).filter(Boolean).join("\n") : "";
			return tool(`${str(item.server)}.${str(item.tool)}`, summaryOf(item.arguments), error || output ? { detail: error || output } : {});
		}
		case "dynamicToolCall":
			return tool(str(item.tool), summaryOf(item.arguments));
		case "webSearch":
			return tool("Web search", str(item.query));
		case "imageView":
			return tool("View image", str(item.path));
		case "collabAgentToolCall":
			return tool("Agent", str(item.tool));
		default:
			return [];
	}
}

/** A tool's arguments as one short line. */
function summaryOf(args: unknown): string {
	if (typeof args === "string") return args;
	const first = Object.values(obj(args)).find((v) => typeof v === "string" && v);
	return typeof first === "string" ? first : args === undefined ? "" : JSON.stringify(args) ?? "";
}

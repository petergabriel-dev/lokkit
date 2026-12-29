// Claude Code through the Agent SDK, on the user's own `claude` (ADR-0021). The only file that
// imports the SDK. One streaming session per conversation: Lokkit starts the process itself through
// spawnClaudeCodeProcess, under the data-folder rule (invariant 2, ADR-0022), and maps the SDK's
// messages to chat events through policy.ts's chatEvent, which caps and cleans them (invariant 10).
// Nothing from the init message (account, organisation, API key source) leaves this file (invariant 6).
import { getSessionMessages, query, type EffortLevel, type Options, type PermissionResult, type SDKMessage, type SDKUserMessage, type SpawnOptions } from "@anthropic-ai/claude-agent-sdk";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { sentText, userEvent, type SendExtras } from "./attachments.ts";
import { checkArgs, claudeCommands, claudeCommandText, COMMAND_REFUSALS, COMMAND_TIMEOUT_MS, commandSpec, slashLeading, type CommandResult, type RunningCommand } from "./commands.ts";
import { endGroup, readUsage, shortRead, type UsageDeps } from "./codex.ts";
import { CantSignIn, type AgentSignIn } from "./signins.ts";
import {
	chatEvent, childEnv, claudeAccount, claudeConnectorOptions, claudeLoginCommand, claudeOptions, claudeSignInOptions, claudeUsageOptions, connectorList, CONNECTOR_READ, emailCard, emailTool, LONG_EMAIL, sessionPath, summaryLine, usageLimit, usageLimits, wrapCommand,
	type AgentInput, type ChatEvent, type ConnectorRead, type EmailKind, type EmailState, type ModelOption, type QuestionEnd, type SignInInput, type UsageInput, type UsageLimit, type UsageResult,
} from "./policy.ts";

/** What Lokkit holds of a running agent, Claude's or Codex's. */
export interface DriverSession {
	/** The agent process's pid, once started. It leads its own process group, so close can end what it started. */
	readonly pid: number | undefined;
	/** The process's exit code once it has exited, or null (killed by a signal, or still running). */
	readonly exitCode: number | null;
	/**
	 * Sends a message now, or after the current turn ends. `instructions`, at Switch to Plan, is the
	 * mode's prompt from that turn on, where the agent can take it (Codex, MF-M7-2); else unused.
	 * M11a: `extras` are the message's attachments; a message that waits keeps its images.
	 */
	send(text: string, instructions?: string, extras?: SendExtras): void;
	/** Interrupts the current turn; messages sent meanwhile still go after it. */
	stop(): Promise<void>;
	/** Answers the pending question `id`; false if no such question is pending. */
	answer(id: string, answers: Record<string, string>): boolean;
	/** Claude Code only: the user's Send or Don't send for the waiting email `id`, once; false if none is waiting by that id. */
	answerEmail?(id: string, send: boolean): boolean;
	/** The conversation's earlier messages, as chat events. */
	history(): Promise<ChatEvent[]>;
	/**
	 * Changes the model and effort from the next turn (M8b, probes P14 and P15b), and reports the
	 * list again with the new choice. Sessions has checked both against the agent's reported list.
	 */
	setModel(model: string, effort: string | undefined): Promise<void>;
	/**
	 * M11c: the canonical ids (commands.ts) of the agent's own commands this session can run in its
	 * mode, from the agent's own listing or version; none when that is unknown (fail closed).
	 */
	commands(): Promise<string[]>;
	/**
	 * M11c: runs one of them natively, once, when the session is idle: never as a model prompt, and the
	 * pending handoff stays for the next message. Resolves once the agent took it; its progress, output
	 * and end arrive as one `command` row. A refusal runs nothing.
	 */
	runCommand(id: string, values: unknown): Promise<CommandResult>;
	/** Settles once the agent has started and answers: a message sent before that can be lost with it. */
	readonly ready: Promise<unknown>;
	/** Asks for these MCP servers again, which didn't start. Nothing waits for them. */
	retryServers(names: readonly string[]): void;
	/** Ends the session and its process. */
	close(): Promise<void>;
	/** Settles when the session has ended, for whatever reason. */
	readonly exited: Promise<void>;
}

/** What became of one of the user's MCP servers as the agent started it. Its error stays in the driver: it can hold what the server printed. */
export type OnServer = (name: string, now: "ready" | "failed" | "signIn") => void;

/**
 * A turn ended, the user's Stop included, before a message that waited for it starts the next one: that one starts with
 * no idle between them. Not called when the process ends first.
 */
export type OnTurnEnd = () => void;

export interface ClaudeDeps {
	/** Every event, already checked by chatEvent. */
	onEvent(event: ChatEvent): void;
	onServer?: OnServer;
	onTurnEnd?: OnTurnEnd;
	/** Tests shorten it: the wait between two reads while a server is still starting. */
	serverWaitMs?: number;
	/** Tests inject fakes; Lokkit uses the SDK's. */
	query?: typeof query;
	getSessionMessages?: typeof getSessionMessages;
	spawn?: typeof spawn;
	/** The prefix on the ids this driver numbers itself; random per launch, so two launches' rows never share an id. Tests fix it. */
	launch?: string;
	/** M11c: how long a command may run before Lokkit stops it. Tests shorten it. */
	commandTimeoutMs?: number;
}

const STOPPED_TEXT = "Stopped.";
const DENIED = "Lokkit doesn't ask the user to approve tools. Continue without this one.";
const DONT_SEND = "The user chose not to send this email. Ask what to change.";
/** An MCP call that ran out or lost its server: its email may have gone out all the same. */
const CUT_OFF = /-3200[01]\b|tim(?:ed|e) ?out|connection closed|aborted/i;

export function startClaude(input: AgentInput, deps: ClaudeDeps): DriverSession {
	const { options, profile } = claudeOptions(input);
	const conversation = input.conversation!;
	const emit = (value: unknown) => {
		const event = chatEvent(value);
		if (event) deps.onEvent(event);
	};
	let child: ChildProcess | undefined;
	let childExit: Promise<void> = Promise.resolve();
	const spawnChild = deps.spawn ?? spawn;
	const spawnClaudeCodeProcess = (opts: SpawnOptions) => {
		const wrapped = wrapCommand(profile, opts.command, opts.args);
		child = spawnChild(wrapped.command, wrapped.args, { cwd: opts.cwd, env: opts.env, stdio: ["pipe", "pipe", "pipe"], signal: opts.signal, detached: true });
		const started = child;
		childExit = new Promise((resolve) => {
			started.once("exit", () => resolve());
			started.once("error", () => resolve());
		});
		// stderr can carry account details; it's drained, never read.
		child.stderr?.resume();
		return child as ChildProcess & { stdin: NonNullable<ChildProcess["stdin"]>; stdout: NonNullable<ChildProcess["stdout"]> };
	};

	const prompt = new Prompt();
	const held: { text: string; images: SendExtras["images"] }[] = [];
	let working = false;
	let stopping = false;
	let ended = false;
	let asked = 0;
	// The handoff (M8b): sent once, before the first message.
	let handoff = input.handoff;
	const launch = deps.launch ?? randomBytes(4).toString("hex");
	const pending = new Map<string, { input: Record<string, unknown>; resolve: (result: PermissionResult, how: QuestionEnd, answers?: Record<string, string>) => void }>();
	const status = (value: "idle" | "working" | "waiting") => !ended && emit({ type: "status", status: value, ...(value === "waiting" && !working ? { turnEnded: true } : {}) });

	// The emails waiting for the user's click, by their card; and those they sent, by the tool call, until it answers.
	const emails = new Map<string, (result: PermissionResult) => void>();
	const sending = new Map<string, string>();
	const emailed = (id: string, state: EmailState, reason?: string) => emit({ type: "emailed", id, state, ...(reason ? { reason } : {}) });
	/** A subagent in the background can ask after its turn ended, so an email can wait with no turn running. */
	const now = () => status(emails.size + pending.size > 0 ? "waiting" : working ? "working" : "idle");
	/** Nobody clicked, so nothing goes out. */
	const dropEmails = (message: string) => {
		for (const end of [...emails.values()]) end({ behavior: "deny", message });
	};
	/** Cut off after Send, before the tool answered. */
	const loseSending = () => {
		for (const id of sending.values()) emailed(id, "unknown");
		sending.clear();
	};
	/** A sent email's tool answered, a subagent's too. */
	const emailResults = (message: unknown) => {
		for (const b of blocks(message)) {
			const id = b.type === "tool_result" ? sending.get(str(b.tool_use_id)) : undefined;
			if (id === undefined) continue;
			sending.delete(str(b.tool_use_id));
			const said = resultText(b.content);
			if (b.is_error !== true) emailed(id, "sent");
			else if (stopping || CUT_OFF.test(said)) emailed(id, "unknown");
			else emailed(id, "notSent", said);
		}
	};
	const askEmail = async (kind: EmailKind, toolInput: Record<string, unknown>, { signal, toolUseID }: { signal: AbortSignal; toolUseID: string }): Promise<PermissionResult> => {
		const id = `${launch}-email-${++asked}`;
		const read = emailCard(kind, toolInput);
		const event = "card" in read ? chatEvent({ type: "email", id, ...read.card }) : null;
		if (!event) {
			const { notice, message } = "refused" in read ? read.refused : LONG_EMAIL;
			emit({ type: "notice", id, level: "info", text: notice });
			return { behavior: "deny", message };
		}
		if (signal.aborted || stopping || ended) return { behavior: "deny", message: "The user stopped the turn." };
		deps.onEvent(event);
		return new Promise<PermissionResult>((resolve) => {
			const end = (result: PermissionResult) => {
				emails.delete(id);
				signal.removeEventListener("abort", onAbort);
				// Said, and logged, before the tool can run.
				if (result.behavior === "allow") sending.set(toolUseID, id);
				emailed(id, result.behavior === "allow" ? "sending" : "notSent");
				resolve(result.behavior === "allow" ? { behavior: "allow", updatedInput: toolInput } : result);
			};
			const onAbort = () => {
				end({ behavior: "deny", message: "The user stopped the turn." });
				now();
			};
			signal.addEventListener("abort", onAbort, { once: true });
			emails.set(id, end);
			now();
		});
	};

	const canUseTool = async (toolName: string, toolInput: Record<string, unknown>, asking: { signal: AbortSignal; toolUseID: string }): Promise<PermissionResult> => {
		const { signal } = asking;
		// Rule 1: only a conversation's agent may ask for one, and only the user's click on its card sends it.
		const email = input.mode === "home" ? emailTool(toolName) : undefined;
		if (email) return askEmail(email, toolInput, asking);
		if (toolName !== "AskUserQuestion") {
			emit({ type: "notice", id: `${launch}-denied-${++asked}`, level: "info", text: `Claude asked to use ${toolName}; Lokkit doesn't approve tools one by one, so it was declined.` });
			return { behavior: "deny", message: DENIED };
		}
		const id = `${launch}-ask-${++asked}`;
		const before = pending.size;
		emit({ type: "question", id, questions: toolInput.questions });
		return new Promise<PermissionResult>((resolve) => {
			const settle = (result: PermissionResult, how: QuestionEnd, answers?: Record<string, string>) => {
				pending.delete(id);
				signal.removeEventListener("abort", onAbort);
				// L19: how this very question ended, once, for the card and the log.
				emit({ type: "settled", id, how, ...(answers ? { answers } : {}) });
				resolve(result);
			};
			const onAbort = () => settle({ behavior: "deny", message: "The user stopped the turn." }, stopping ? "stopped" : "withdrawn");
			signal.addEventListener("abort", onAbort, { once: true });
			pending.set(id, { input: toolInput, resolve: settle });
			if (before === 0) status("waiting");
		});
	};

	const sdkOptions = { ...options, spawnClaudeCodeProcess, canUseTool, stderr: () => {} } as Options;
	const q = (deps.query ?? query)({ prompt, options: sdkOptions });
	const mapper = new Mapper(emit, input.cwd);

	// The models Claude offers (probe P15a): `value` is the id Lokkit saves and sends, `displayName` its label.
	let models: ModelOption[] | undefined;
	let chosen: { model?: string; effort?: string } = { ...(input.model !== undefined ? { model: input.model } : {}), ...(input.effort !== undefined ? { effort: input.effort } : {}) };
	const reportModels = () => models && emit({ type: "models", models, ...chosen });
	const ready = Promise.resolve()
		.then(() => q.supportedModels())
		.then((list) => {
			models = list.map((m) => ({ id: m.value, label: m.displayName, efforts: m.supportsEffort ? [...(m.supportedEffortLevels ?? [])] : [] }));
			if (!ended) reportModels();
		})
		.catch(() => {
			// No list: the picker stays off, and a change is refused until one is reported.
		});

	// M11c: Claude's own command listing, with no model turn (P19). Asked for each time: the SDK answers
	// with the latest list, so a command that appears mid-session and shares a name takes Lokkit's away.
	const listing = (): Promise<string[]> => Promise.resolve()
		.then(() => q.supportedCommands())
		.then((list) => claudeCommands(Array.isArray(list) ? list : [], input.mode))
		.catch(() => []);
	let command: RunningCommand | undefined;
	const timeoutMs = deps.commandTimeoutMs ?? COMMAND_TIMEOUT_MS;
	/** The command's row, with its output and why it failed. */
	const commandRow = (run: RunningCommand, state: "running" | "done" | "stopped" | "failed", error?: string) => {
		const detail = run.output.join("\n\n").trim();
		emit({ type: "command", id: run.row, name: run.name, state, ...(detail ? { detail } : {}), ...(error ? { error } : {}) });
	};

	// How the user's own servers and connectors are, until none is still starting, at most 30 reads: at the launch, then after each turn.
	const servers = new Set([...Object.keys(input.claudeServers ?? {}), ...[...input.addedServers ?? [], ...input.connectors ?? []].map((s) => s.name)]);
	let checking = servers.size === 0 || !deps.onServer;
	const checkServers = async () => {
		if (checking) return;
		checking = true;
		try {
			for (let tries = 0; tries < 30 && !ended; tries++) {
				const mine = (await q.mcpServerStatus()).filter((s) => servers.has(s.name));
				for (const { name, status } of mine) {
					const now = { connected: "ready", failed: "failed", "needs-auth": "signIn" }[status as string] as Parameters<OnServer>[1] | undefined;
					if (now) deps.onServer!(name, now);
				}
				if (!mine.some((s) => s.status === "pending")) break;
				await delay(deps.serverWaitMs ?? 1000, undefined, { ref: false });
			}
		} catch {
			// No answer, or the session ended: nothing to say about them.
		}
		checking = false;
	};
	void checkServers();

	const push = (text: string, images: SendExtras["images"] = []) => {
		working = true;
		// Text that would dispatch as a command reaches the model as written (P20a, P20b).
		prompt.push(text, images, slashLeading(text));
		now();
	};
	const endTurn = () => {
		if (stopping) loseSending();
		working = false;
		stopping = false;
		deps.onTurnEnd?.();
		void checkServers();
		const next = held.shift();
		if (next !== undefined) push(next.text, next.images);
		else now();
	};

	const exited = (async () => {
		emit({ type: "conversation", id: conversation });
		status("idle");
		let failure: string | undefined;
		try {
			for await (const message of q) {
				if (message.type === "system" && message.subtype === "init") {
					if (message.session_id !== conversation) emit({ type: "conversation", id: message.session_id });
					continue;
				}
				if (message.type === "result" && command) {
					// M11c: the command's end is its row's, not a notice: done with its output, stopped, or failed with why.
					const run = command;
					command = undefined;
					clearTimeout(run.timer);
					const text = message.subtype === "success" && !message.is_error ? message.result : "";
					if (text && run.output.length === 0) run.output.push(text);
					if (run.timedOut) commandRow(run, "failed", COMMAND_REFUSALS.timedOut(run.name, Math.round(timeoutMs / 60_000)));
					else if (stopping && message.subtype === "error_during_execution") commandRow(run, "stopped");
					else if (message.subtype !== "success") commandRow(run, "failed", (Array.isArray(message.errors) ? message.errors.join("\n") : "") || `/${run.name} ended with ${message.subtype}.`);
					else if (message.is_error) commandRow(run, "failed", message.result || `/${run.name} ended with an error.`);
					else commandRow(run, "done");
					endTurn();
					continue;
				}
				// M11c: a local command's output is a message from model <synthetic> (R1): the row's output, never an agent reply.
				if (command && message.type === "assistant" && (message.message as { model?: unknown } | null)?.model === "<synthetic>") {
					for (const b of blocks(message.message)) if (b.type === "text" && str(b.text)) command.output.push(str(b.text));
					continue;
				}
				if (message.type === "result") {
					if (message.subtype !== "success") {
						// An interrupted turn ends error_during_execution with is_error (probe P4): stopped, not failed.
						if (stopping && message.subtype === "error_during_execution") emit({ type: "notice", id: `result-${message.uuid}`, level: "info", text: STOPPED_TEXT });
						else emit({ type: "notice", id: `result-${message.uuid}`, level: "error", text: (Array.isArray(message.errors) ? message.errors.join("\n") : "") || `Claude's turn ended with ${message.subtype}.` });
					} else if (message.is_error) {
						emit({ type: "notice", id: `result-${message.uuid}`, level: "error", text: message.result || "Claude's turn ended with an error." });
					}
					endTurn();
					continue;
				}
				try {
					if (message.type === "user") emailResults(message.message);
					mapper.message(message);
				} catch {
					// A malformed message is dropped, never allowed to end the session (invariant 10).
				}
			}
		} catch (error) {
			failure = error instanceof Error ? error.message : String(error);
		} finally {
			for (const { resolve } of pending.values()) resolve({ behavior: "deny", message: "The session ended." }, "withdrawn");
			dropEmails("The session ended.");
			loseSending();
			if (command) {
				clearTimeout(command.timer);
				commandRow(command, "failed", COMMAND_REFUSALS.ended_during);
				command = undefined;
			}
			prompt.end();
			if (!ended) emit(failure === undefined ? { type: "status", status: "ended" } : { type: "status", status: "error", error: failure });
			ended = true;
		}
		await childExit;
	})();

	return {
		get pid() {
			return child?.pid;
		},
		get exitCode() {
			return child?.exitCode ?? null;
		},
		send(text, _instructions, extras) {
			if (ended) return;
			emit(userEvent(`${launch}-user-${++asked}`, text, extras));
			// A fresh session's first message carries the record of the conversation so far (M8b); the row shows the user's text only.
			const sent = sentText(handoff, text, extras);
			handoff = undefined;
			const images = extras?.images ?? [];
			if (working) held.push({ text: sent, images });
			else push(sent, images);
		},
		async commands() {
			return ended ? [] : listing();
		},
		async runCommand(id, values) {
			if (ended) return { ok: false, error: COMMAND_REFUSALS.ended };
			if (working || held.length > 0) return { ok: false, error: COMMAND_REFUSALS.busy("Claude") };
			const spec = commandSpec("claude", id);
			if (!spec || !(await listing()).includes(id)) return { ok: false, error: COMMAND_REFUSALS.unsupported("Claude Code") };
			const checked = checkArgs(spec, values);
			if (!checked.ok) return { ok: false, error: `${checked.error} Nothing ran.` };
			// Checked again after the await: a message may have started a turn meanwhile.
			if (ended) return { ok: false, error: COMMAND_REFUSALS.ended };
			if (working || held.length > 0) return { ok: false, error: COMMAND_REFUSALS.busy("Claude") };
			const run: RunningCommand = { row: `${launch}-command-${++asked}`, name: spec.name, output: [], timer: undefined, timedOut: false };
			command = run;
			run.timer = setTimeout(() => {
				if (command !== run) return;
				run.timedOut = true;
				stopping = true;
				void q.interrupt().catch(() => {});
			}, timeoutMs);
			commandRow(run, "running");
			working = true;
			// Normal dispatch: the CLI runs its own command (P21, R1). The handoff isn't touched.
			prompt.push(claudeCommandText(spec, checked.values), [], false);
			status("working");
			return { ok: true };
		},
		async stop() {
			if (ended) return;
			if (emails.size > 0) {
				dropEmails("The user stopped the turn.");
				now();
			}
			if (!working) return;
			stopping = true;
			for (const { resolve } of pending.values()) resolve({ behavior: "deny", message: "The user stopped the turn." }, "stopped");
			await q.interrupt().catch(() => {});
		},
		answer(id, answers) {
			const question = pending.get(id);
			if (!question) return false;
			question.resolve({ behavior: "allow", updatedInput: { ...question.input, answers } }, "answered", answers);
			if (pending.size === 0) now();
			return true;
		},
		answerEmail(id, send) {
			const end = emails.get(id);
			if (!end) return false;
			end(send ? { behavior: "allow" } : { behavior: "deny", message: DONT_SEND });
			now();
			return true;
		},
		async setModel(model, effort) {
			// Both apply from the next turn of the running session (probe P15b); null restores the model's default effort.
			await q.setModel(model);
			// Sessions checked the level against Claude's own list for this model.
			await q.applyFlagSettings({ effortLevel: (effort ?? null) as EffortLevel | null });
			chosen = { model, ...(effort !== undefined ? { effort } : {}) };
			reportModels();
		},
		async history() {
			const messages = await (deps.getSessionMessages ?? getSessionMessages)(conversation, { dir: input.cwd });
			const events: ChatEvent[] = [];
			const replay = new Mapper((value) => {
				const event = chatEvent(value);
				if (event) events.push(event);
			}, input.cwd);
			for (const m of messages) {
				if (m.parent_tool_use_id !== null) continue;
				try {
					replay.message({ type: m.type, message: m.message, parent_tool_use_id: null, uuid: m.uuid } as SDKMessage, true);
				} catch {
					// Dropped, as in a live session.
				}
			}
			return events;
		},
		ready,
		retryServers(names) {
			void Promise.allSettled(names.map(async (name) => q.reconnectMcpServer(name))).then(checkServers);
		},
		async close() {
			dropEmails("The session ended.");
			prompt.end();
			q.close();
			await exited;
		},
		exited,
	};
}

type ShortDeps = UsageDeps & Pick<ClaudeDeps, "query" | "spawn">;

/** A Claude Code that gets no message: `start` runs it, `failed` rejects when it stops, and `end` lets go of it and gives its process. */
function shortClaude(deps: ShortDeps) {
	let child: ChildProcess | undefined;
	let q: ReturnType<typeof query> | undefined;
	const start = ({ options, profile }: { options: Record<string, unknown>; profile: string }) => {
		const failed = Promise.withResolvers<never>();
		// The process also exits once the read is over, when nothing waits on this.
		failed.promise.catch(() => {});
		const spawnClaudeCodeProcess = (opts: SpawnOptions) => {
			const wrapped = wrapCommand(profile, opts.command, opts.args);
			// shortRead ends the whole group, so the SDK's own signal isn't passed on.
			child = (deps.spawn ?? spawn)(wrapped.command, wrapped.args, { cwd: opts.cwd, env: opts.env, stdio: ["pipe", "pipe", "pipe"], detached: true });
			child.once("error", failed.reject);
			child.once("exit", () => failed.reject(new Error("Claude Code stopped")));
			// stderr can carry account details; it's drained, never read.
			child.stderr?.resume();
			return child as ChildProcess & { stdin: NonNullable<ChildProcess["stdin"]>; stdout: NonNullable<ChildProcess["stdout"]> };
		};
		// The prompt never yields: no message is sent, so no model turn runs.
		q = (deps.query ?? query)({ prompt: new Prompt(), options: { ...options, spawnClaudeCodeProcess, stderr: () => {} } as Options });
		return { q, failed: failed.promise };
	};
	const end = () => {
		q?.close();
		return child;
	};
	return { start, end };
}

/** Claude Code's plan limits, from a process that gets no message and ends with the answer. */
export function readClaudeUsage(input: UsageInput, deps: ShortDeps = {}): Promise<UsageResult> {
	const claude = shortClaude(deps);
	const read = async () => {
		const { q, failed } = claude.start(claudeUsageOptions(input));
		// The SDK marks this call experimental. If it goes or changes shape, the read fails and nothing else does.
		const limits = claudeLimits(await Promise.race([q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), failed]));
		if (!limits) throw new Error("Claude Code gave no limits");
		return limits;
	};
	return readUsage("Claude Code", read, claude.end, deps);
}

/**
 * The account's claude.ai connectors, from a process that gets no message and ends with the answer. Claude Code lists
 * them a moment after it starts, and connects each one in its own time, so this looks until they have settled.
 */
export function readConnectors(input: UsageInput, deps: ShortDeps & { limits?: Partial<Record<keyof typeof CONNECTOR_READ, number>> } = {}): Promise<ConnectorRead> {
	const claude = shortClaude(deps);
	const { everyMs, noneMs, settleMs, timeoutMs } = { ...CONNECTOR_READ, ...deps.limits };
	const read = async (): Promise<ConnectorRead> => {
		const { q, failed } = claude.start(claudeConnectorOptions(input));
		const account = claudeAccount(await Promise.race([q.accountInfo(), failed]));
		if (account !== "account") return { ok: true, account, connectors: [] };
		const started = performance.now();
		for (;;) {
			const { connectors, pending } = connectorList(await Promise.race([q.mcpServerStatus(), failed]));
			const waited = performance.now() - started;
			if (waited >= (connectors.length ? (pending ? settleMs : 0) : noneMs)) return { ok: true, account, connectors };
			await Promise.race([delay(everyMs), failed]);
		}
	};
	return shortRead("Lokkit couldn't read your connectors from Claude Code.", read, claude.end, { timeoutMs, ...(deps.signal ? { signal: deps.signal } : {}) });
}

/**
 * One sign-in to a web server through a Claude Code that gets no message (settings README §9). It listens on this Mac
 * for the browser's answer and keeps the result itself, so the process must live until `done` settles.
 */
export function claudeSignIn(input: SignInInput, deps: ShortDeps & { everyMs?: number } = {}): AgentSignIn {
	const claude = shortClaude(deps);
	const { everyMs = 300 } = deps;
	let login: ChildProcess | undefined;
	let started: ReturnType<typeof claude.start> | undefined;
	const running = () => started ??= claude.start(claudeSignInOptions(input));
	const state = async (): Promise<"needed" | "signedIn"> => {
		const { q, failed } = running();
		for (;;) {
			const server = (await Promise.race([q.mcpServerStatus(), failed])).find((s) => s.name === input.name);
			if (server?.status === "needs-auth") return "needed";
			// ponytail: Claude Code doesn't say whether a server it reached wanted a sign-in at all; Codex does, and the page asks both.
			if (server?.status === "connected") return "signedIn";
			if (server && server.status !== "pending") throw new Error(server.error ?? "Claude Code couldn't reach this server.");
			await Promise.race([delay(everyMs), failed]);
		}
	};
	/**
	 * The one place that uses the two calls the SDK has and its types don't: `mcpAuthenticate` and `mcpClearAuth`. Gone
	 * from the SDK, or unknown to the user's Claude Code, both read as CantSignIn.
	 */
	const auth = async (call: "mcpAuthenticate" | "mcpClearAuth"): Promise<Block> => {
		const { q, failed } = running();
		const run = (q as unknown as Block)[call];
		if (typeof run !== "function") throw new CantSignIn();
		try {
			return (await Promise.race([run.call(q, input.name), failed]) ?? {}) as Block;
		} catch (error) {
			throw error instanceof Error && /unsupported control request/i.test(error.message) ? new CantSignIn() : error;
		}
	};
	/** `claude mcp login`, for a server in the user's own settings. Its output holds the address, so none of it is read. */
	const ownLogin = () => new Promise<void>((resolve, reject) => {
		const { command, args } = claudeLoginCommand(input);
		login = (deps.spawn ?? spawn)(command, args, { cwd: input.cwd, env: childEnv(input.env), stdio: ["ignore", "ignore", "ignore"], detached: true });
		login.once("error", reject);
		login.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`Claude Code's sign-in ended with code ${code}.`))));
	});
	return {
		state,
		async start() {
			if (await state() === "signedIn") return { done: Promise.resolve() };
			let answer: Block;
			try {
				answer = await auth("mcpAuthenticate");
			} catch (error) {
				if (error instanceof CantSignIn && input.found) return { done: ownLogin() };
				throw error;
			}
			const done = (async () => {
				while (await state() === "needed") await delay(everyMs);
			})();
			return { ...(typeof answer.authUrl === "string" ? { address: answer.authUrl } : {}), done };
		},
		async out() {
			await auth("mcpClearAuth");
		},
		async end() {
			await Promise.all([endGroup(claude.end()), endGroup(login)]);
		},
	};
}

/** Claude Code's usage answer as limits; every key not named here is dropped. Null when it isn't one. */
export function claudeLimits(answer: unknown): UsageLimit[] | null {
	const { rate_limits_available: available, rate_limits: limits } = (answer ?? {}) as Block;
	// An API key, Bedrock or Vertex: no plan limits apply.
	if (available === false) return [];
	if (available !== true || typeof limits !== "object" || limits === null) return null;
	const { five_hour, seven_day, seven_day_opus, seven_day_sonnet, model_scoped } = limits as Block;
	const row = (value: unknown, window: "5h" | "weekly", name?: string) => {
		const { utilization, resets_at } = (value ?? {}) as Block;
		return usageLimit(window, window === "5h" ? "5 hours" : "Weekly", utilization, resets_at, name);
	};
	return usageLimits([
		row(five_hour, "5h"), row(seven_day, "weekly"), row(seven_day_opus, "weekly", "Opus"), row(seven_day_sonnet, "weekly", "Sonnet"),
		...(Array.isArray(model_scoped) ? model_scoped.map((m) => row(m, "weekly", str((m as Block | null)?.display_name))) : []),
	]);
}

/** The user's messages, as the SDK's streaming input. */
class Prompt implements AsyncIterable<SDKUserMessage> {
	#queue: SDKUserMessage[] = [];
	#wake: (() => void) | undefined;
	#done = false;
	/** M11a: with images, the content is their blocks and then the text, as Claude's vision guide orders them; without, the plain string it always was. */
	push(text: string, images: SendExtras["images"] = [], composed = false): void {
		const content: SDKUserMessage["message"]["content"] = images.length === 0 ? text : [
			...images.map((image) => ({ type: "image" as const, source: { type: "base64" as const, media_type: image.type, data: image.data } })),
			{ type: "text" as const, text },
		];
		// M11c: `client_composed` delivers the text as written: no command dispatch and no @path expansion.
		this.#queue.push({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, ...(composed ? { client_composed: true as const } : {}) });
		this.#wake?.();
	}
	end(): void {
		this.#done = true;
		this.#wake?.();
	}
	async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
		for (;;) {
			const next = this.#queue.shift();
			if (next) yield next;
			else if (this.#done) return;
			else await new Promise<void>((resolve) => (this.#wake = resolve));
		}
	}
}

type Block = Record<string, unknown>;
const blocks = (message: unknown): Block[] => {
	const content = (message as { content?: unknown } | null)?.content;
	return Array.isArray(content) ? (content as Block[]).filter((b) => typeof b === "object" && b !== null) : [];
};
const str = (value: unknown) => (typeof value === "string" ? value : "");

/** SDK messages to raw chat events, for chatEvent to check. Sub-agents' own messages are skipped. */
class Mapper {
	#emit: (value: unknown) => void;
	/** The streaming message's id, from its message_start. */
	#streaming: string | undefined;
	/** Each agent row's text so far, joined from its text blocks. */
	#texts = new Map<string, string[]>();
	#tools = new Map<string, { name: string; summary: string; diff?: string; command?: string; input: Block }>();
	/** The session's folder, dropped from file paths (D10). */
	#cwd: string;
	constructor(emit: (value: unknown) => void, cwd: string) {
		this.#emit = emit;
		this.#cwd = cwd;
	}

	message(m: SDKMessage, replay = false): void {
		if ("parent_tool_use_id" in m && m.parent_tool_use_id !== null) return;
		if (m.type === "stream_event") {
			const e = (m.event ?? {}) as unknown as Block;
			if (e.type === "message_start") this.#streaming = str((e.message as Block | undefined)?.id) || undefined;
			const delta = e.delta as Block | undefined;
			if (e.type === "content_block_delta" && delta?.type === "text_delta" && this.#streaming) this.#emit({ type: "delta", id: this.#streaming, text: str(delta.text) });
			return;
		}
		if (m.type === "assistant") {
			const id = str((m.message as unknown as Block | null)?.id) || m.uuid;
			for (const b of blocks(m.message)) {
				if (b.type === "text") {
					const texts = this.#texts.get(id) ?? [];
					texts.push(str(b.text));
					this.#texts.set(id, texts);
					this.#emit({ type: "text", id, text: texts.join("\n\n") });
				} else if (b.type === "tool_use") {
					const name = str(b.name);
					const toolInput = (b.input ?? {}) as Block;
					// The whole command, when its one-line summary doesn't show all of it (both events carry it).
					const command = name === "Bash" && typeof toolInput.command === "string" && summaryLine(toolInput.command) !== toolInput.command ? { command: toolInput.command } : {};
					const tool = { name, summary: summarize(name, toolInput, this.#cwd), ...diffOf(name, toolInput), ...command, input: toolInput };
					this.#tools.set(str(b.id), tool);
					// AskUserQuestion shows as its question card, not as a tool row.
					const { input: _, ...shown } = tool;
					if (name !== "AskUserQuestion") this.#emit({ type: "tool", id: str(b.id), ...shown, state: "running" });
				}
			}
			return;
		}
		if (m.type === "user") {
			const content = (m.message as { content?: unknown } | null)?.content;
			if (replay && typeof content === "string") this.#emit({ type: "user", id: m.uuid, text: content });
			const all = blocks(m.message);
			// A1: the result's own data (structuredPatch) rides on a message with exactly one tool_result. Replayed history has none.
			const result = all.filter((b) => b.type === "tool_result").length === 1 ? (m as { tool_use_result?: unknown }).tool_use_result : undefined;
			for (const [i, b] of all.entries()) {
				if (b.type === "text" && replay) this.#emit({ type: "user", id: `${m.uuid}.${i}`, text: str(b.text) });
				if (b.type !== "tool_result") continue;
				const tool = this.#tools.get(str(b.tool_use_id));
				if (!tool || tool.name === "AskUserQuestion") continue;
				const { input, ...shown } = tool;
				const hunks = patchOf(tool.name, input, result, this.#cwd);
				this.#emit({ type: "tool", id: str(b.tool_use_id), ...shown, ...(hunks ? { diff: hunks } : {}), state: b.is_error === true ? "failed" : "ok", detail: resultText(b.content) });
			}
		}
	}
}

function resultText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part) => (part && typeof part === "object" && (part as Block).type === "text" ? str((part as Block).text) : "")).filter(Boolean).join("\n");
}

/** A tool call's one-line summary: its command, path (from the session's folder, D10), pattern or URL, else its first text field. */
export function summarize(name: string, input: Record<string, unknown>, cwd = ""): string {
	for (const key of ["command", "file_path", "notebook_path", "pattern", "url", "query", "description", "prompt"]) {
		if (typeof input[key] === "string" && input[key]) return key.endsWith("_path") ? sessionPath(input[key] as string, cwd) : (input[key] as string);
	}
	const first = Object.values(input).find((v) => typeof v === "string" && v);
	return typeof first === "string" ? first : name;
}

type Hunk = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] };
const isHunk = (h: unknown): h is Hunk => {
	const o = h as Record<string, unknown> | null;
	return typeof o === "object" && o !== null && ["oldStart", "oldLines", "newStart", "newLines"].every((k) => typeof o[k] === "number" && Number.isFinite(o[k]))
		&& Array.isArray(o.lines) && o.lines.every((l) => typeof l === "string");
};

/**
 * A finished Edit or Write as a unified diff with real line numbers, from Claude Code's `structuredPatch`: `--- path`,
 * then each hunk verbatim. An empty patch for a new file is one all-added hunk. Anything else (empty, missing,
 * malformed) is undefined, and the row keeps today's text.
 */
function patchOf(name: string, input: Block, result: unknown, cwd: string): string | undefined {
	if (name !== "Edit" && name !== "Write") return undefined;
	const r = result as Record<string, unknown> | null;
	if (typeof r !== "object" || r === null || !Array.isArray(r.structuredPatch) || typeof input.file_path !== "string") return undefined;
	const head = `--- ${sessionPath(input.file_path, cwd)}`;
	if (r.structuredPatch.length > 0) {
		if (!r.structuredPatch.every(isHunk)) return undefined;
		return [head, ...(r.structuredPatch as Hunk[]).flatMap((h) => [`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...h.lines])].join("\n");
	}
	// ponytail: a Write update with originalFile null means "too large to diff" (sdk-tools.d.ts), not a new file, so only
	// Write's own "create", or an Edit (no type) of a file that had no content, counts as new.
	const created = r.type === "create" || (r.type === undefined && r.originalFile === null);
	const text = name === "Write" ? input.content : input.new_string;
	if (!created || typeof text !== "string" || text === "") return undefined;
	const lines = (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
	return [head, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join("\n");
}

/** Edit and Write calls as lines removed and added; nothing for other tools. */
function diffOf(name: string, input: Record<string, unknown>): { diff?: string } {
	const lines = (text: unknown, mark: string) => str(text).split("\n").map((line) => `${mark}${line}`);
	if (name === "Edit" && typeof input.old_string === "string") return { diff: [...lines(input.old_string, "-"), ...lines(input.new_string, "+")].join("\n") };
	if (name === "Write" && typeof input.content === "string") return { diff: lines(input.content, "+").join("\n") };
	return {};
}

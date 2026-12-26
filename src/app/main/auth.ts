// Each CLI's own sign-in (ADR-0021, M7 task 12): its status command, read by exit code only, and its
// login command, started with no flags and stdin from /dev/null, so Lokkit writes nothing to it
// (invariant 6). Only cleaned text lines and a yes or no leave this module. No electron here.
import { execFile, spawn } from "node:child_process";
import { AUTH_COMMANDS, childEnv, LOGIN_LIMITS, loginLine, type Cli } from "./policy.ts";

/** How long a status check may take (spec: 10 s). */
export const STATUS_TIMEOUT_MS = 10_000;
/** How long a login may wait for the user to finish in the browser. */
export const LOGIN_TIMEOUT_MS = 10 * 60_000;
/** How long a login that was told to end has before it's killed. */
const LOGIN_GRACE_MS = 2000;

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Whether the CLI is signed in: true on exit 0, false on another exit code, null when the check
 * couldn't run or took over the limit. Its output is never read.
 */
export function authStatus(bin: string, cli: Cli, env: Env, timeoutMs = STATUS_TIMEOUT_MS): Promise<boolean | null> {
	return new Promise((resolve) => {
		const child = execFile(bin, [...AUTH_COMMANDS[cli].status], { env: childEnv(env), timeout: timeoutMs, maxBuffer: 1 << 20 }, (error) => {
			if (!error) return resolve(true);
			const failed = error as NodeJS.ErrnoException & { killed?: boolean };
			resolve(typeof failed.code === "number" && !failed.killed ? false : null);
		});
		child.stdin?.end();
	});
}

/**
 * Runs the CLI's own login and calls `onLine` with each line a window may see (loginLine), at most
 * LOGIN_LIMITS.lines. Resolves when it exits, or `started: false` when it couldn't be started.
 * On `signal` (Cancel, or Lokkit quitting) or past the time limit its process group gets SIGTERM, then
 * SIGKILL after 2 s; a signal that came first starts nothing.
 */
export function runLogin(bin: string, cli: Cli, env: Env, onLine: (text: string) => void, signal: AbortSignal, timeoutMs = LOGIN_TIMEOUT_MS): Promise<{ started: false } | { started: true; exitCode: number | null }> {
	return new Promise((resolve) => {
		if (signal.aborted) return resolve({ started: false });
		const child = spawn(bin, [...AUTH_COMMANDS[cli].login], { env: childEnv(env), stdio: ["ignore", "pipe", "pipe"], detached: true });
		let sent = 0;
		const reader = () => {
			let rest = "";
			return {
				push(chunk: Buffer | string, end = false) {
					const lines = (rest + chunk.toString()).split(/\r?\n|\r/);
					rest = end ? "" : lines.pop() ?? "";
					// A line with no break yet is capped, so a stream with none can't grow without limit.
					if (rest.length > 64 * 1024) rest = rest.slice(0, 64 * 1024);
					for (const line of lines) {
						const text = loginLine(line);
						if (text !== null && sent < LOGIN_LIMITS.lines) {
							sent += 1;
							onLine(text);
						}
					}
				},
			};
		};
		const out = reader();
		const err = reader();
		child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
		// The login's own group only; never 0 or 1, which are Lokkit's own group and every process the user owns.
		const kill = (name: NodeJS.Signals) => {
			if (child.pid === undefined || child.pid <= 1) return;
			try {
				process.kill(-child.pid, name);
			} catch {
				// already gone
			}
		};
		let grace: NodeJS.Timeout | undefined;
		const end = () => {
			if (grace) return;
			kill("SIGTERM");
			grace = setTimeout(() => {
				kill("SIGKILL");
				// A program that left the group can still hold the pipes open; `close` doesn't wait for it.
				child.stdout.destroy();
				child.stderr.destroy();
			}, LOGIN_GRACE_MS);
		};
		const timer = setTimeout(end, timeoutMs);
		signal.addEventListener("abort", end, { once: true });
		const settled = () => {
			clearTimeout(timer);
			clearTimeout(grace);
			signal.removeEventListener("abort", end);
		};
		child.on("error", () => {
			settled();
			resolve({ started: false });
		});
		child.on("close", (code) => {
			settled();
			// Ended early: anything it left in its group goes with it.
			if (grace) kill("SIGKILL");
			out.push("", true);
			err.push("", true);
			resolve({ started: true, exitCode: code });
		});
	});
}

/** The command a user runs in Terminal when the login can't start here. */
export function loginCommand(cli: Cli): string {
	return [cli, ...AUTH_COMMANDS[cli].login].join(" ");
}

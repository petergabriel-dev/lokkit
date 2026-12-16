/// <reference types="vite/client" />
// Lokkit's server process (M8a), built to out/main/server.js. The Electron process starts it on the
// app's own binary as Node (ELECTRON_RUN_AS_NODE=1), with an IPC channel as its fourth stdio entry, and
// is its only client. It owns the store, the agent sessions, Builds, git and the relays' socket
// (api.ts). It opens no TCP or UDP listener (invariant 7) and imports no Electron.
import inspector from "node:inspector";
import { join } from "node:path";
import buildPrompt from "../prompts/build.md?raw";
import codePrompt from "../prompts/code.md?raw";
import discussPrompt from "../prompts/discuss.md?raw";
import homePrompt from "../prompts/home.md?raw";
import planTemplate from "../prompts/plan-template.md?raw";
import planBase from "../prompts/plan.md?raw";
import { serve } from "./api.ts";
import { combinedPrompt, planPrompt, readSkills, type Skills } from "./policy.ts";
import { processPort } from "./rpc.ts";

// The MCP relay each session's CLI starts, on this same binary as Node.
const RELAY = join(import.meta.dirname, "mcp.js");
// Lokkit's Claude plugin: its skills (ADR-0007), at the same place relative to out/main/ in a dev run
// and in the packaged app (ADR-0020).
const PLUGIN_DIR = join(import.meta.dirname, "../../src/app/plugin");

function start(): void {
	// Read once at start. A failure is kept, and refuses every launch with a message naming the file.
	let skills: Skills;
	try {
		skills = readSkills(PLUGIN_DIR);
	} catch (error) {
		skills = error instanceof Error ? error : new Error(String(error));
	}
	const PLAN_PROMPT = planPrompt(planBase, planTemplate);
	const { shutdown } = serve({
		port: processPort(process),
		prompts: { discuss: discussPrompt, plan: PLAN_PROMPT, combined: combinedPrompt(discussPrompt, PLAN_PROMPT), build: buildPrompt, code: codePrompt, home: homePrompt },
		env: process.env,
		execPath: process.execPath,
		relay: RELAY,
		pluginDir: PLUGIN_DIR,
		skills,
	});
	// No orphan agents: the Electron process gone (its channel closed), or a signal (Ctrl-C in `npm
	// start` reaches this process too), ends every session, then exits. Once.
	let exiting = false;
	const exit = () => {
		if (exiting) return;
		exiting = true;
		void shutdown().finally(() => process.exit(0));
	};
	process.on("disconnect", exit);
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, exit);
	// As in the Electron process: an error is logged and the server carries on.
	process.on("uncaughtException", (error) => console.error("lokkit server:", error));
	process.on("unhandledRejection", (error) => console.error("lokkit server:", error));
}

// A debugging port is a network listener. SIGUSR1 opens Node's inspector on 127.0.0.1:9229 unless a
// listener takes the signal (invariant 7).
process.on("SIGUSR1", () => {});
// Refuse to run with an inspector open, or without the Electron process's channel.
if (inspector.url() !== undefined) {
	console.error("Lokkit won't run with a debugging port open: it opens no network listener.");
	process.exit(1);
} else if (!process.send) {
	console.error("Lokkit's server runs only as the Lokkit app's child process.");
	process.exit(1);
} else {
	start();
}

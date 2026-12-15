// O8: can each agent write a valid proposal card from the syntax OpenUI generates? Three tries per agent.
// Live, on the user's own sign-ins; run from the repository root: node spike/openui/o8.ts <claude-bin> <codex-bin>
// Each try runs in a new empty temp folder. Prints only results, never account details.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLibrary, createParser, defineComponent } from "@openuidev/lang-core";
import { z } from "zod/v4";

const [claudeBin, codexBin, only] = process.argv.slice(2);
if (!claudeBin || !codexBin) throw new Error("usage: node spike/openui/o8.ts <claude-bin> <codex-bin> [claude|codex]");

const noop = () => null;
const cli = z.enum(["claude", "codex"]);
const model = z.string().describe("A model id from the list Lokkit gave, exactly.");
const effort = z.string().describe("An effort level that model offers.");
const SwitchAgent = defineComponent({ name: "SwitchAgent", description: "Continue this conversation with the other agent.", props: z.object({ cli, model: model.optional(), effort: effort.optional() }), component: noop });
const SwitchToPlan = defineComponent({ name: "SwitchToPlan", description: "Switch this Discuss conversation to Plan.", props: z.object({}), component: noop });
const SwitchToCode = defineComponent({ name: "SwitchToCode", description: "Continue this conversation in Code mode.", props: z.object({}), component: noop });
const SetModel = defineComponent({ name: "SetModel", description: "Change this conversation's model.", props: z.object({ model, effort: effort.optional() }), component: noop });
const NewThread = defineComponent({ name: "NewThread", description: "Start a new conversation from this one's record.", props: z.object({ cli, mode: z.enum(["discuss", "plan", "code"]), model: model.optional(), effort: effort.optional() }), component: noop });
const ProposalCard = defineComponent({
	name: "ProposalCard", description: "One suggestion for the user's next step. The user acts on it by clicking; it changes nothing by itself.",
	props: z.object({ reason: z.string().describe("One line, at most 200 characters."), actions: z.array(z.union([SwitchAgent.ref, SwitchToPlan.ref, SwitchToCode.ref, SetModel.ref, NewThread.ref])).describe("1 to 3 actions.") }),
	component: noop,
});
const library = createLibrary({ components: [ProposalCard, SwitchAgent, SwitchToPlan, SwitchToCode, SetModel, NewThread], root: "ProposalCard" });
const parser = createParser(library.toJSONSchema(), library.root);
const syntax = library.prompt({ preamble: "You write one proposal card in OpenUI Lang." });

const lists = "Saved models. claude: claude-opus-5-5 (efforts low, medium, high), claude-sonnet-5-5 (efforts low, medium, high). codex: gpt-6-codex (efforts low, medium, high, xhigh).";
const scenarios = [
	"The user is in a Claude Code Discuss conversation and asks: 'This refactor is big, who should plan it?' Propose planning it with Codex on gpt-6-codex, high effort, in a new thread.",
	"The user is in a Codex Discuss conversation that is shaped and ready to plan. Propose switching this conversation to Plan, or to Claude Code on claude-opus-5-5.",
	"The user is in a Claude Code Code conversation and the task has grown to a new feature. Propose starting a new Plan thread with Claude Code.",
];
const ask = (scenario: string) => `${syntax}\n\n${lists}\n\n${scenario}\n\nReply with the OpenUI Lang program only: no prose, no code fence. Don't run any tools.`;

function run(bin: string, args: string[], cwd: string): Promise<string> {
	return new Promise((resolve) => {
		const env = { ...process.env, OPENUI_TELEMETRY_DISABLED: "1", DO_NOT_TRACK: "1" };
		for (const k of Object.keys(env)) if (k.startsWith("CLAUDE_CODE_") || k === "CLAUDECODE" || k.startsWith("CMUX_")) delete env[k];
		// stdin closed: `codex exec` otherwise waits for it to end (seen 2026-12-16: three 240 s timeouts).
		const child = execFile(bin, args, { cwd, env, timeout: 240_000, maxBuffer: 1 << 20 }, (error, stdout) => resolve(error && !stdout ? `ERROR ${error.message.split("\n")[0]}` : stdout));
		child.stdin?.end();
	});
}

function check(output: string): { ok: boolean; detail: string } {
	const text = output.trim().replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/, "").trim();
	const result = parser.parse(text);
	const errors = result.meta.errors.map((e) => e.code);
	const ok = result.root?.typeName === "ProposalCard" && errors.length === 0 && !result.meta.incomplete && result.meta.unresolved.length === 0;
	return { ok, detail: `root=${result.root?.typeName} errors=${JSON.stringify(errors)} unresolved=${JSON.stringify(result.meta.unresolved)} text=${JSON.stringify(text.slice(0, 220))}` };
}

console.log(`O8 syntax prompt: ${syntax.length} characters`);
for (const [agent, argv] of [
	["claude", (p: string) => [claudeBin, ["-p", p, "--max-turns", "1", "--output-format", "text"]]],
	["codex", (p: string) => [codexBin, ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "--output-last-message", "last.txt", p]]],
] as const) {
	if (only && agent !== only) continue;
	let valid = 0;
	for (const [i, scenario] of scenarios.entries()) {
		const dir = mkdtempSync(join(tmpdir(), "lokkit-o8-"));
		try {
			const [bin, args] = argv(ask(scenario));
			const output = await run(bin, args, dir);
			// Codex prints its whole transcript; its answer alone is in the file it was asked to write.
			let answer = output;
			if (agent === "codex") try { answer = readFileSync(join(dir, "last.txt"), "utf8"); } catch { /* no answer: check the output */ }
			const { ok, detail } = check(answer);
			if (ok) valid++;
			console.log(`O8 ${agent} try ${i + 1}: ${ok ? "valid" : "INVALID"} ${detail}`);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}
	console.log(`O8-${agent} ${valid >= 2 ? "PASS" : "FAIL"} ${valid}/3 valid cards`);
}

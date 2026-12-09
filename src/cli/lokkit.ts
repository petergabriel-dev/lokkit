#!/usr/bin/env node
// lokkit: the docs-only CLI (ADR-0009). It works on the current folder and has
// no commands for plans, Builds or commits.
// Exit codes: 0 ok or warnings only, 1 errors or a failed write, 2 usage.

import { parseArgs } from "node:util";
import { DocsWriteError, applyInit, check, planInit, update, type Finding } from "../docs/docs.ts";

const USAGE = `Usage: lokkit docs <command>

Commands:
  init [--dry-run]  Create the missing engineering docs and pointer blocks.
                    Never overwrites a file. --dry-run only lists what it would do.
  check             Report errors and warnings. Never writes; exits 1 on errors.
  update            Rebuild the decisions index and the AGENTS.md/CLAUDE.md
                    pointer blocks.

Runs in the current folder.`;

function usageError(message: string): number {
	console.error(`lokkit: ${message}\n\n${USAGE}`);
	return 2;
}

function printFindings(kind: "error" | "warning", findings: readonly Finding[]): void {
	for (const finding of findings) console.log(`${kind} ${finding.path}: ${finding.message}`);
}

async function run(command: string, dryRun: boolean, cwd: string): Promise<number> {
	if (command === "init") {
		const plan = await planInit(cwd);
		if (dryRun) {
			for (const file of plan.create) console.log(`would create ${file.path}`);
			for (const path of plan.skip) console.log(`would skip ${path} (exists)`);
			for (const path of plan.pointerBlocks) console.log(`would add pointer block to ${path}`);
			return 0;
		}
		const result = await applyInit(cwd, plan);
		for (const path of result.created) console.log(`created ${path}`);
		for (const path of result.skipped) console.log(`skipped ${path} (exists)`);
		for (const path of result.pointerBlocks) console.log(`pointer block ${path}`);
		return 0;
	}
	if (command === "check") {
		const result = await check(cwd);
		printFindings("error", result.errors);
		printFindings("warning", result.warnings);
		console.log(`${result.errors.length} errors, ${result.warnings.length} warnings`);
		return result.errors.length > 0 ? 1 : 0;
	}
	// update
	const result = await update(cwd);
	printFindings("error", result.errors);
	for (const path of result.written) console.log(`wrote ${path}`);
	for (const path of result.unchanged) console.log(`unchanged ${path}`);
	return result.errors.length > 0 ? 1 : 0;
}

async function main(argv: string[]): Promise<number> {
	let parsed;
	try {
		parsed = parseArgs({
			args: argv,
			allowPositionals: true,
			options: { "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
		});
	} catch (error) {
		return usageError((error as Error).message);
	}
	const { values, positionals } = parsed;
	if (values.help) {
		console.log(USAGE);
		return 0;
	}
	const [group, command, ...rest] = positionals;
	if (group !== "docs" || command === undefined) return usageError("expected `lokkit docs <command>`");
	if (!["init", "check", "update"].includes(command)) return usageError(`unknown command: docs ${command}`);
	if (rest.length > 0) return usageError(`unexpected argument: ${rest[0]}`);
	if (values["dry-run"] && command !== "init") return usageError("--dry-run only applies to init");

	try {
		return await run(command, values["dry-run"] === true, process.cwd());
	} catch (error) {
		// No stack trace: name the file and the error code.
		if (error instanceof DocsWriteError) console.error(`lokkit: ${error.message}`);
		else {
			const { code, path, message } = error as { code?: string; path?: string; message?: string };
			console.error(`lokkit: ${code && path ? `${code} ${path}` : (message ?? String(error))}`);
		}
		return 1;
	}
}

process.exitCode = await main(process.argv.slice(2));

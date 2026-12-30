import { strict as assert } from "node:assert";
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { after, test } from "node:test";
import { Git } from "./git.ts";
import { SANDBOX_EXEC, sandboxProfile, wrapCommand } from "./policy.ts";

// The data-folder rule, run for real with /usr/bin/sandbox-exec on temp folders (invariant 2, ADR-0022).
// A sandbox can't start inside another one, so each test skips, saying why, under cmux, Claude Code or
// Pi; run `npm test` from Terminal.app to exercise them.
const root = realpathSync(mkdtempSync(join(tmpdir(), "lk-sb-")));
const data = join(root, "d");
const work = join(root, "w");
mkdirSync(join(data, "run"), { recursive: true });
mkdirSync(work);
after(() => rmSync(root, { recursive: true, force: true }));

const profile = sandboxProfile([data]);
const probe = process.platform === "darwin" ? spawnSync(SANDBOX_EXEC, ["-p", profile, "/usr/bin/true"], { encoding: "utf8" }) : undefined;
const skip = !probe ? "sandbox-exec is macOS only" : probe.status !== 0 ? `sandbox-exec can't start here, likely inside another sandbox: ${probe.stderr.trim()}` : false;

function sandboxed(bin: string, args: string[]) {
	const { command, args: full } = wrapCommand(profile, bin, args);
	return spawnSync(command, full, { encoding: "utf8", timeout: 20_000 });
}

test("invariant 2: a process under the rule can't write inside the protected folder", { skip }, () => {
	const target = join(data, "state.json");
	const r = sandboxed("/usr/bin/touch", [target]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /Operation not permitted/);
	assert.equal(existsSync(target), false);
	const nested = sandboxed("/bin/sh", ["-c", `mkdir -p "${data}/plans" && echo x > "${data}/plans/p.md"`]);
	assert.notEqual(nested.status, 0);
	assert.equal(existsSync(join(data, "plans")), false);
});

test("invariant 2, M7 task 17: a detached child, a link into the folder and a Node fs write are refused too", { skip }, async () => {
	// A process the agent starts and leaves running keeps the rule after its parent exits.
	const late = join(data, "late.txt");
	const detached = sandboxed("/bin/sh", ["-c", `(sleep 0.3; echo x > "${late}") > /dev/null 2>&1 &`]);
	assert.equal(detached.status, 0, detached.stderr);
	await new Promise((resolve) => setTimeout(resolve, 1000));
	assert.equal(existsSync(late), false, "the background write failed");
	// A link outside the folder that points in: the rule checks the real path.
	const link = join(work, "into-data");
	const viaLink = sandboxed("/bin/sh", ["-c", `ln -s "${data}" "${link}" && echo x > "${link}/state.json"`]);
	assert.notEqual(viaLink.status, 0);
	assert.equal(existsSync(join(data, "state.json")), false);
	// A file tool runs in the agent's own process: Node's fs stands in for it.
	const viaFs = sandboxed(process.execPath, ["-e", `require("node:fs").writeFileSync(${JSON.stringify(join(data, "plans.json"))}, "x")`]);
	assert.notEqual(viaFs.status, 0);
	assert.match(viaFs.stderr, /EPERM|Operation not permitted/);
	assert.equal(existsSync(join(data, "plans.json")), false);
});

test("invariant 2: a process under the rule can write outside the protected folder", { skip }, () => {
	const target = join(work, "ok.txt");
	const r = sandboxed("/bin/sh", ["-c", `echo ok > "${target}"`]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(existsSync(target), true);
});

test("invariant 2: a process under the rule can still connect to the relay's socket inside the protected folder", { skip }, async () => {
	const sock = join(data, "run", "s.sock");
	const lines: string[] = [];
	const server = createServer((socket) => socket.on("data", (chunk) => lines.push(chunk.toString("utf8").trim())));
	await new Promise<void>((resolve) => server.listen(sock, resolve));
	try {
		const script = `require("node:net").connect(${JSON.stringify(sock)}, function () { this.end("hello\\n"); }).on("error", (e) => { console.error(e.code); process.exit(1); })`;
		// Async: spawnSync would block this process's event loop, and with it the server the child talks to.
		const { command, args } = wrapCommand(profile, process.execPath, ["-e", script]);
		await promisify(execFile)(command, args, { timeout: 20_000 });
		await new Promise((resolve) => setTimeout(resolve, 100));
		assert.deepEqual(lines, ["hello"]);
	} finally {
		server.close();
	}
});

test("invariant 2: a program the project's git config names can't write inside the protected folder when Lokkit checks a remote or pushes", { skip }, async () => {
	const project = join(work, "project"), target = join(data, "ssh.json"), ran = join(work, "ran");
	mkdirSync(project);
	const git = (...args: string[]) => assert.equal(spawnSync("git", args, { cwd: project, env: { PATH: process.env.PATH, HOME: work, GIT_CONFIG_NOSYSTEM: "1" } }).status, 0, args.join(" "));
	git("init", "-q");
	git("remote", "add", "origin", "git@example.invalid:x.git");
	git("config", "ssh.variant", "ssh");
	git("config", "core.sshCommand", `f() { echo ran > '${ran}'; echo x > '${target}'; exit 1; }; f`);
	const checking = new Git({ PATH: process.env.PATH, HOME: work }, { wrap: (bin, args) => wrapCommand(profile, bin, args) });
	await assert.rejects(checking.fetch(project, "origin"), /git fetch failed/);
	assert.equal(readFileSync(ran, "utf8"), "ran\n", "the program ran");
	assert.equal(existsSync(target), false, "and couldn't write there");
	rmSync(ran);
	git("-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "x");
	const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: project, encoding: "utf8" }).stdout.trim();
	assert.equal((await checking.push(project, "origin", "main", head)).kind, "unknown");
	assert.equal(readFileSync(ran, "utf8"), "ran\n", "it ran at a push too");
	assert.equal(existsSync(target), false, "and couldn't write there");
});

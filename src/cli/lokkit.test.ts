import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "lokkit.ts");

function tempRepo(t: TestContext): string {
	const dir = mkdtempSync(join(tmpdir(), "lokkit-cli-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function lokkit(cwd: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
	const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf-8" });
	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function snapshot(root: string): Map<string, string> {
	const files = new Map<string, string>();
	const walk = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) walk(path);
			else files.set(relative(root, path), `${statSync(path).mtimeMs}:${readFileSync(path, "base64")}`);
		}
	};
	walk(root);
	return files;
}

const ADR = "---\nid: ADR-0001\ntitle: First\nstatus: Active\ndate: 2026-12-09\nreadWhen: always\n---\n";

test("--help prints usage and exits 0", (t) => {
	const result = lokkit(tempRepo(t), "--help");
	assert.equal(result.status, 0);
	assert.match(result.stdout, /^Usage: lokkit docs <command>/);
});

test("usage errors exit 2", (t) => {
	const root = tempRepo(t);
	for (const args of [[], ["docs"], ["plan"], ["docs", "nope"], ["docs", "check", "extra"], ["docs", "check", "--check"], ["docs", "update", "--dry-run"]]) {
		const result = lokkit(root, ...args);
		assert.equal(result.status, 2, `lokkit ${args.join(" ")}`);
		assert.match(result.stderr, /^lokkit: /);
	}
	assert.deepEqual(readdirSync(root), []);
});

test("init --dry-run lists the plan and writes nothing", (t) => {
	const root = tempRepo(t);
	const result = lokkit(root, "docs", "init", "--dry-run");
	assert.equal(result.status, 0);
	assert.match(result.stdout, /^would create docs\/engineering\/manifest\.json$/m);
	assert.match(result.stdout, /^would add pointer block to AGENTS\.md$/m);
	assert.deepEqual(readdirSync(root), []);
});

test("init, then check passes; a stale index fails check until update", (t) => {
	const root = tempRepo(t);
	const init = lokkit(root, "docs", "init");
	assert.equal(init.status, 0);
	assert.match(init.stdout, /^created docs\/engineering\/manifest\.json$/m);
	assert.match(init.stdout, /^pointer block CLAUDE\.md$/m);

	const clean = lokkit(root, "docs", "check");
	assert.equal(clean.status, 0);
	assert.equal(clean.stdout, "0 errors, 0 warnings\n");

	writeFileSync(join(root, "docs/engineering/decisions/ADR-0001-first.md"), ADR);
	const before = snapshot(root);
	const stale = lokkit(root, "docs", "check");
	assert.equal(stale.status, 1);
	assert.match(stale.stdout, /^error docs\/engineering\/decisions\/README\.md: Stale; run lokkit docs update$/m);
	assert.deepEqual(snapshot(root), before);

	const fixed = lokkit(root, "docs", "update");
	assert.equal(fixed.status, 0);
	assert.match(fixed.stdout, /^wrote docs\/engineering\/decisions\/README\.md$/m);
	assert.match(fixed.stdout, /^unchanged AGENTS\.md$/m);
	assert.equal(lokkit(root, "docs", "check").status, 0);
});

test("warnings alone exit 0", (t) => {
	const root = tempRepo(t);
	lokkit(root, "docs", "init");
	rmSync(join(root, "docs/engineering/traps.md"));
	const result = lokkit(root, "docs", "check");
	assert.equal(result.status, 0);
	assert.match(result.stdout, /^warning docs\/engineering\/traps\.md: Missing canonical doc$/m);
	assert.match(result.stdout, /^0 errors, 1 warnings$/m);
});

test("check and update on a repository that isn't initialized exit 1 and write nothing", (t) => {
	const root = tempRepo(t);
	for (const command of ["check", "update"]) {
		const result = lokkit(root, "docs", command);
		assert.equal(result.status, 1);
		assert.match(result.stdout, /^error docs\/engineering: Not initialized; run lokkit docs init$/m);
	}
	assert.deepEqual(readdirSync(root), []);
});

test("a failed write exits 1 with the path and code, no stack trace", (t) => {
	const root = tempRepo(t);
	lokkit(root, "docs", "init");
	mkdirSync(join(root, "docs/engineering/decisions"), { recursive: true });
	writeFileSync(join(root, "docs/engineering/decisions/ADR-0001-first.md"), ADR);
	const decisions = join(root, "docs/engineering/decisions");
	chmodSync(decisions, 0o555);
	try {
		const result = lokkit(root, "docs", "update");
		assert.equal(result.status, 1);
		assert.match(result.stderr, /^lokkit: cannot write docs\/engineering\/decisions\/README\.md \((EACCES|EPERM)\)\n$/);
	} finally {
		chmodSync(decisions, 0o755);
	}
});

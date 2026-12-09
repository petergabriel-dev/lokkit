// Golden tests against pi-docs' frozen output (ADR-0010; roadmap rows 12–13).
// Hermetic: reads only test/fixtures/, written by scripts/pi-docs-goldens.ts.
// Nothing here imports or reads Pi (invariant 8).

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, update } from "../src/docs/docs.ts";
import { mergePointerBlock } from "../src/docs/format.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const GENERATED = ["docs/engineering/decisions/README.md", "AGENTS.md", "CLAUDE.md"];

function copyFixture(t: TestContext, name: string): string {
	const dir = mkdtempSync(join(tmpdir(), "lokkit-golden-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	cpSync(join(FIXTURES, name, "repo"), dir, { recursive: true });
	return dir;
}

for (const name of ["pi-extensions", "lokkit"]) {
	test(`${name}: update leaves pi-docs' files byte-identical`, async (t) => {
		const repo = copyFixture(t, name);
		const result = await update(repo);
		assert.deepEqual(result.errors, []);
		assert.deepEqual(result.written, [], "Lokkit's output differs from what pi-docs wrote");
		for (const path of GENERATED) {
			assert.ok(
				readFileSync(join(repo, path)).equals(readFileSync(join(FIXTURES, name, "expected", path))),
				`${path} differs from pi-docs' output`,
			);
		}
	});

	test(`${name}: Lokkit's check passes on the pi-docs-written repository`, async (t) => {
		const { errors, warnings } = await check(copyFixture(t, name));
		assert.deepEqual(errors, []);
		if (name === "pi-extensions") {
			assert.equal(warnings.length, 11);
			assert.ok(warnings.every((warning) => warning.message === "Missing readWhen"));
		} else {
			assert.deepEqual(warnings, []);
		}
	});
}

test("pointer-block merge matches pi-docs on every case", () => {
	const { cases } = JSON.parse(readFileSync(join(FIXTURES, "spoke-merge-cases.json"), "utf-8")) as {
		cases: Array<{ name: string; input: string | null; expected: string }>;
	};
	assert.ok(cases.length >= 8);
	for (const { name, input, expected } of cases) {
		assert.equal(mergePointerBlock(input), expected, name);
	}
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loginCommand } from "./auth.ts";
import { COMMANDS, parseCopy } from "./copy.ts";
import { CLIS } from "./policy.ts";

test("onboarding: each command's exact text, and the sign-in commands are the ones Lokkit runs", () => {
	assert.deepEqual(COMMANDS, {
		"claude-install": "curl -fsSL https://claude.ai/install.sh | bash",
		"codex-install": "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
		"claude-login": "claude auth login",
		"codex-login": "codex login",
		"claude-version": "claude --version",
		"codex-version": "codex --version",
		"git-init": "git init",
		"git-identity": 'git config --global user.name "Your Name"\ngit config --global user.email "you@example.com"',
		"git-install": "xcode-select --install",
	});
	for (const cli of CLIS) assert.equal(COMMANDS[`${cli}-login`], loginCommand(cli));
	for (const [name, text] of Object.entries(COMMANDS)) assert.equal(parseCopy({ command: name }), text);
});

test("onboarding: copy:command takes exactly one known name, never text", () => {
	for (const bad of [
		undefined, null, "git-init", {}, [], ["git-init"], { command: "rm -rf ~" }, { command: "" }, { command: "git init" }, { command: "toString" }, { command: "__proto__" }, { command: "constructor" },
		{ command: ["git-init"] }, { command: 1 }, { command: "git-init", text: "x" }, { text: "git-init" },
	]) assert.equal(parseCopy(bad), null, JSON.stringify(bad));
});

test("onboarding: the Electron process writes the clipboard for its own page only, waits for it, and web permissions stay refused", () => {
	const main = readFileSync(fileURLToPath(new URL("./main.ts", import.meta.url)), "utf8");
	const at = main.indexOf('ipcMain.handle("copy:command"');
	const body = main.slice(at, main.indexOf("\n\t}));", at));
	assert.ok(body.includes("guard<boolean>(() => false"));
	assert.ok(body.indexOf("!senderWindow(event) || text === null) return false;") > 0 && body.indexOf("return false;") < body.indexOf("await clipboard.writeText(text)"));
	assert.equal(main.split("clipboard.").length, 2, "one use");
	assert.ok(main.includes("setPermissionCheckHandler(() => false)"));
	assert.match(main, /setPermissionRequestHandler\(\([^)]*\) => \w+\(false\)\)/);
	assert.doesNotMatch(readFileSync(fileURLToPath(new URL("./copy.ts", import.meta.url)), "utf8"), /^import/m, "the page loads it");
});

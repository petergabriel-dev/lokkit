import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { APP_ZIP, BUNDLE_ID, cliPackageJson, fuseConfig, ICONS, ignorePath, packagerOptions } from "../scripts/package.ts";

test("packaging: asar off, the bundle id, darwin/arm64, the installed Electron, pruned, and no PTY helper step", () => {
	const options = packagerOptions("/repo", "45.6.2", { "electron-v45.6.2-darwin-arm64.zip": "abc" });
	assert.equal(options.asar, false);
	assert.equal(options.appBundleId, "dev.lokkit.app");
	assert.equal(BUNDLE_ID, "dev.lokkit.app");
	assert.deepEqual([options.platform, options.arch, options.electronVersion, options.prune, options.out], ["darwin", "arm64", "45.6.2", true, "/repo/dist"]);
	assert.equal(options.osxSign, undefined, "no certificate");
	assert.deepEqual(options.download, { checksums: { "electron-v45.6.2-darwin-arm64.zip": "abc" } }, "the cached zip, checked offline");
	assert.equal(options.afterPrune, undefined, "nothing to make executable since the terminal went (M7)");
	assert.equal(APP_ZIP, "Lokkit-darwin-arm64.zip");
});

test("packaging: the app icon is an .icns and an .icon, both in the repository, whose layers all exist", () => {
	assert.deepEqual(packagerOptions("/repo", "45.6.2", {}).icon, ["/repo/assets/icon/Lokkit-legacy.icns", "/repo/assets/icon/Lokkit.icon"]);
	const root = new URL("../", import.meta.url);
	const [icns, icon] = ICONS;
	assert.equal(readFileSync(new URL(icns, root)).subarray(0, 4).toString("latin1"), "icns");
	const json = JSON.parse(readFileSync(new URL(`${icon}/icon.json`, root), "utf8")) as { groups: { layers: { "image-name": string }[] }[] };
	const images = json.groups.flatMap((group) => group.layers.map((layer) => layer["image-name"]));
	assert.equal(images.length, 2);
	for (const image of images) assert.ok(existsSync(new URL(`${icon}/Assets/${image}`, root)), image);
});

test("packaging: the ignore keeps out/, the plugin, package.json and node_modules with the SDK's JavaScript, and drops the rest and the SDK's binaries", () => {
	for (const kept of ["", "/out", "/out/main/main.js", "/out/main/mcp.js", "/out/main/server.js", "/src", "/src/app", "/src/app/plugin", "/src/app/plugin/skills/impeccable/SKILL.md",
		"/package.json", "/node_modules", "/node_modules/react/package.json", "/node_modules/@anthropic-ai", "/node_modules/@anthropic-ai/claude-agent-sdk",
		"/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs", "/node_modules/@anthropic-ai/claude-agent-sdk/package.json"]) {
		assert.equal(ignorePath(kept), false, kept);
	}
	for (const dropped of ["/src/app/main/main.ts", "/src/app/renderer/App.tsx", "/src/docs/docs.ts", "/src/cli/lokkit.ts", "/src/app/plugins", "/docs", "/docs/engineering/invariants.md",
		"/spike/m0/x.mjs", "/test/golden.test.ts", "/scripts/package.ts", "/assets/icon/Lokkit-legacy.icns", "/dist", "/package-lock.json", "/.git", "/node_modules/.bin/tsc", "/node_modules/electron/index.js", "/outer",
		"/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64", "/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude", "/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/package.json"]) {
		assert.equal(ignorePath(dropped), true, dropped);
	}
});

test("packaging: only RunAsNode (on) and the inspector arguments fuse (off) are set, and the ad-hoc signature is redone", async () => {
	const { FuseV1Options, FuseVersion } = await import("@electron/fuses");
	const config = fuseConfig(FuseVersion, FuseV1Options);
	assert.deepEqual(config, { version: FuseVersion.V1, resetAdHocDarwinSignature: true, [FuseV1Options.RunAsNode]: true, [FuseV1Options.EnableNodeCliInspectArguments]: false });
	assert.deepEqual(Object.keys(config).filter((key) => /^\d+$/.test(key)).sort(), [String(FuseV1Options.RunAsNode), String(FuseV1Options.EnableNodeCliInspectArguments)].sort());
	// The packager the script imports is installed (the driver's devDependency commit).
	assert.equal(typeof (await import("@electron/packager")).packager, "function");
});

test("packaging: the CLI's package.json has no dependencies, is a module, and its bin is built JavaScript", () => {
	const json = cliPackageJson("0.0.0");
	assert.equal(json.name, "lokkit");
	assert.equal(json.type, "module");
	assert.deepEqual(json.engines, { node: ">=22.18" });
	assert.match((json.bin as { lokkit: string }).lokkit, /^cli\/lokkit\.js$/);
	for (const key of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) assert.equal(json[key], undefined, key);
	const root = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
	assert.equal(root.scripts.package, "node scripts/package.ts");
	assert.ok(readFileSync(new URL("../.gitignore", import.meta.url), "utf8").split("\n").includes("dist/"));
});
